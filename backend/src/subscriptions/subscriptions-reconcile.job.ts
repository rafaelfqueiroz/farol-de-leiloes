// SPEC-012 (ADR-005): the safety net under the webhook. Stripe retries a failed delivery for about
// 3 days and then gives up, and a holder that died after acknowledging a covered event leaves its
// information unread, so a record can stay behind the provider until some later event. Once a day
// this, under ONE run-level lock (two replicas do not both run it):
//
//   1. finishes refunds left half done ("refunded but still active", a claim whose holder died);
//   2. asks the provider about checkouts that have a session and no subscription of ours: a buyer
//      who PAID while the events never arrived is recovered through the normal sync (the office is
//      created, duplicates are resolved), an expired session is removed, and a record whose session
//      is not confirmed expired or unpaid is never removed (a provider error keeps it);
//   3. re-reads, through `SubscriptionsService.refresh` (the webhook's own lease and dirty-mark
//      path), every subscription that is not lapsed (and those lapsed in the last 14 days) last
//      synced more than 12 hours ago, a record the job cannot read sorting after the others so it
//      cannot starve the batch;
//   4. removes the checkouts whose creation never finished (no session id) after 3 days.
//
// Before all of it, it finishes the releases of former payers that are still owed (BR-012-31). Those
// also have a schedule of their own, every 10 minutes: a renewal is charged about one hour after its
// invoice is made, so a repair every few minutes takes the former owner's card away in time, and a
// daily one would not. With nothing owed it is one query, with no index of its own, and writes nothing.
//
// It relies on the provider's dunning ENDING in a cancel, a required provider setting (ARCHITECTURE
// §13, runbook). AR-03: idempotent and safe to re-run; every run is recorded (success or failure) in
// jobexecutions. AR-04: switched off by SUBSCRIPTIONS_RECONCILE_ENABLED. AR-25: the cron states its
// zone. SC-15: the logs carry counts and stable codes only.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BRASILIA_TIME_ZONE } from '../common/clock/brasilia-time.js';
import { Clock } from '../common/clock/clock.js';
import { DomainError } from '../common/errors/domain-error.js';
import { RunMode } from '../common/job-execution.js';
import { InJobContext } from '../common/observability/job-context.js';
import { jobErrorCode } from '../common/services/job-error-code.js';
import { JobExecutionService } from '../common/services/job-execution.service.js';
import schedulerConfig, { type SchedulerConfig } from '../config/scheduler.config.js';
import { reconcileCutoffs } from './domain/reconcile-window.js';
import { PaymentEventsRepository } from './payment-events.repository.js';
import {
  PAYER_RELEASE_JOB,
  PayerReleaseService,
  type ReleaseRepair,
} from './payer-release.service.js';
import { SubscriptionsBillingService } from './subscriptions-billing.service.js';
import { SubscriptionsRepository } from './subscriptions.repository.js';
import { SubscriptionsService } from './subscriptions.service.js';

export const SUBSCRIPTIONS_RECONCILE_JOB = 'subscriptions-reconcile';

/** Bounds one run: the oldest syncs first; the rest are read tomorrow (or by their next event). */
export const RECONCILE_BATCH_SIZE = 200;
/** Bounds the refunds and the unconfirmed checkouts one run looks at. */
export const RECONCILE_SIDE_BATCH_SIZE = 50;

/**
 * The run-level lock: a claim on a document of the event ledger (token and expiry, one conditional
 * update), so two replicas do not both run the job. It never gets a `processedAt`, so it is
 * claimable again as soon as it is released or expires.
 */
export const RECONCILE_LOCK_ID = 'job:subscriptions-reconcile';
export const RECONCILE_LOCK_MS = 2 * 60 * 60 * 1000;

/**
 * BR-012-31: the lock of the 10-minute repair, kept in the same way. It ends before the next run is
 * due, so a holder that died costs one run at most; and a repair begins nothing once it has ended.
 */
export const PAYER_RELEASE_LOCK_ID = 'job:subscriptions-payer-release';
export const PAYER_RELEASE_LOCK_MS = 9 * 60 * 1000;

/** What one run did, as counts. */
export interface ReconcileOutcome {
  /** Records read from the provider again. */
  readonly reread: number;
  /** Of those, the ones whose status was not what the provider says (a lost event healed). */
  readonly healed: number;
  /** Records that could not be handled this time (the provider unreachable, a fault). */
  readonly failed: number;
  /** Abandoned checkouts removed (expired sessions and creations that never finished). */
  readonly purged: number;
  /** Refunds left half done that were finished (the subscription is now ended). */
  readonly refundsFinished: number;
  /** Paid checkouts whose events never arrived, recovered through the sync. */
  readonly recovered: number;
  /** BR-012-31: offices whose former payer was released; one still owed counts as `failed`. */
  readonly releasesFinished: number;
}

@Injectable()
export class SubscriptionsReconcileJob {
  private readonly logger = new Logger(SubscriptionsReconcileJob.name);

  constructor(
    private readonly subscriptions: SubscriptionsRepository,
    private readonly sync: SubscriptionsService,
    private readonly billing: SubscriptionsBillingService,
    private readonly events: PaymentEventsRepository,
    private readonly jobs: JobExecutionService,
    private readonly clock: Clock, // AR-24
    @Inject(schedulerConfig.KEY) private readonly config: SchedulerConfig,
    private readonly releases: PayerReleaseService,
  ) {}

  // AR-25: the zone is explicit. 03:30 in Brasília, away from the Caixa import.
  @Cron('30 3 * * *', { timeZone: BRASILIA_TIME_ZONE })
  @InJobContext(SUBSCRIPTIONS_RECONCILE_JOB) // AR-46
  async reconcileDaily(): Promise<void> {
    if (!this.config.subscriptionsReconcile.enabled) return;
    await this.run();
  }

  // AR-25. At minutes 5, 15, 25...: never at the minute of the daily run, which does the same.
  @Cron('5-59/10 * * * *', { timeZone: BRASILIA_TIME_ZONE })
  @InJobContext(PAYER_RELEASE_JOB) // AR-46
  async releasePayers(): Promise<void> {
    if (!this.config.subscriptionsReconcile.enabled) return;
    await this.runPayerReleases();
  }

  /**
   * BR-012-31: one repair of the releases that are owed, recorded when there was one; never throws.
   * Answers null when nothing was owed, another replica holds the lock, or the run failed as a whole.
   */
  async runPayerReleases(): Promise<ReleaseRepair | null> {
    try {
      if (!(await this.releases.anyOwed())) return null;
    } catch (error) {
      return this.failed(PAYER_RELEASE_JOB, error);
    }
    const lock = { id: PAYER_RELEASE_LOCK_ID, milliseconds: PAYER_RELEASE_LOCK_MS };
    return this.once(PAYER_RELEASE_JOB, lock, async (until) => {
      const outcome = await this.releases.repair(until);
      this.logger.log(
        `Former payers released: ${outcome.finished} offices, ${outcome.owed} still owed`,
      );
      return { outcome, complete: outcome.owed === 0 };
    });
  }

  /**
   * One run, recorded; never throws (a cron callback that throws only logs noise). Answers null
   * when it did not run: another replica holds the lock, or the run failed as a whole.
   */
  async run(): Promise<ReconcileOutcome | null> {
    const lock = { id: RECONCILE_LOCK_ID, milliseconds: RECONCILE_LOCK_MS };
    return this.once(SUBSCRIPTIONS_RECONCILE_JOB, lock, async (until) => {
      const outcome = await this.reconcile(until);
      this.logger.log(
        `Subscriptions reconciled: ${outcome.reread} re-read, ${outcome.healed} healed, ` +
          `${outcome.failed} failed, ${outcome.purged} abandoned checkouts removed, ` +
          `${outcome.recovered} paid checkouts recovered, ${outcome.refundsFinished} refunds ` +
          `finished, ${outcome.releasesFinished} former payers released`,
      );
      return { outcome, complete: outcome.failed === 0 };
    });
  }

  /** Runs `work` under the lock and records how it ended. `work` is told when the lock ends. */
  private async once<T>(
    job: string,
    lock: { readonly id: string; readonly milliseconds: number },
    work: (until: Date) => Promise<{ outcome: T; complete: boolean }>,
  ): Promise<T | null> {
    const token = randomUUID();
    const claimedAt = this.clock.now();
    const until = new Date(claimedAt.getTime() + lock.milliseconds);
    try {
      await this.events.record(lock.id, 'job-lock', claimedAt);
      if (!(await this.events.claimProcessing(lock.id, token, claimedAt, until))) {
        this.logger.log(`${job} skipped: another instance is running it`);
        return null;
      }
    } catch (error) {
      return this.failed(job, error);
    }
    try {
      const { outcome, complete } = await work(until);
      if (complete) await this.jobs.recordExecution(job, RunMode.AUTO);
      else await this.jobs.recordFailure(job, RunMode.AUTO, 'PARTIAL_FAILURE');
      return outcome;
    } catch (error) {
      return this.failed(job, error);
    } finally {
      await this.events.releaseProcessing(lock.id, token).catch(() => undefined);
    }
  }

  private async failed(job: string, error: unknown): Promise<null> {
    const code = jobErrorCode(error);
    this.logger.error(`${job} failed: ${code}`);
    await this.jobs.recordFailure(job, RunMode.AUTO, code);
    return null;
  }

  private async reconcile(until: Date): Promise<ReconcileOutcome> {
    const now = this.clock.now();
    const cutoffs = reconcileCutoffs(now);
    // BR-012-31, first: a former owner's card may be charged at the next renewal.
    const releases = await this.releases.repair(until);
    let failed = releases.owed;
    let refundsFinished = 0;
    let recovered = 0;
    let purged = 0;

    // 1. A refund left half done is finished (the money is back, the subscription must end).
    for (const record of await this.subscriptions.findRefundsToFinish(RECONCILE_SIDE_BATCH_SIZE)) {
      try {
        await this.billing.completeRefund(record);
        refundsFinished += 1;
      } catch (error) {
        // A live claim is somebody else's cancel in progress: not a failure of the job.
        if (error instanceof DomainError && error.code === 'CANCEL_IN_PROGRESS') continue;
        failed += 1;
        this.logger.warn(`Refund of ${record.id} could not be finished: ${jobErrorCode(error)}`);
      }
    }

    // 2. Checkouts the buyer may have paid while the events never arrived.
    const unconfirmed = await this.subscriptions.findPendingWithSession(
      cutoffs.sessionBefore,
      RECONCILE_SIDE_BATCH_SIZE,
    );
    for (const record of unconfirmed) {
      try {
        const outcome = await this.billing.recoverPendingCheckout(record);
        if (outcome === 'recovered') recovered += 1;
        if (outcome === 'removed') purged += 1;
      } catch (error) {
        // The provider could not say: the record stays (it is never removed unconfirmed).
        failed += 1;
        this.logger.warn(`Checkout ${record.id} could not be checked: ${jobErrorCode(error)}`);
      }
    }

    // 3. The subscriptions themselves.
    const due = await this.subscriptions.findIdsToReconcile({
      staleBefore: cutoffs.staleBefore,
      lapsedSince: cutoffs.lapsedSince,
      limit: RECONCILE_BATCH_SIZE,
    });
    let reread = 0;
    let healed = 0;
    for (const { id, status } of due) {
      try {
        const record = await this.sync.refresh(id);
        reread += 1;
        if (record.status !== status) healed += 1;
      } catch (error) {
        failed += 1;
        // Sorted after the others next time, so it cannot starve the batch.
        await this.subscriptions.markReconcileFailed(id, now);
        this.logger.warn(`Subscription ${id} could not be re-read: ${jobErrorCode(error)}`);
      }
    }

    // 4. Creations that never finished.
    purged += await this.subscriptions.purgeOrphanedPending(cutoffs.pendingBefore);
    return {
      reread,
      healed,
      failed,
      purged,
      refundsFinished,
      recovered,
      releasesFinished: releases.finished,
    };
  }
}
