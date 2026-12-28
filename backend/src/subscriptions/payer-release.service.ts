// SPEC-012 BR-012-31, SPEC-011 BR-011-39 (ADR-005): when an office passes to another owner, the former
// one stops paying its plan. That is owed from the instant of the change: a mark on every subscription of
// the office, written in the same transaction. The release then works on each marked record, in four steps:
//
//   1. a plan in effect stops renewing at the end of the paid period, and a scheduled change is dropped;
//   2. a checkout still open is closed at the provider and its record removed;
//   3. the payment methods of the former owner are detached from the customer, for good, and the present
//      owner's name, e-mail and account id take the place of theirs;
//   4. the record says that nobody pays, and that nothing is owed.
//
// Steps 1 and 3 ask only for what a fresh read of the provider shows is left, and step 4 comes only when
// one shows nothing. So every step can be repeated, and a run that stops anywhere loses nothing: the mark
// is still there, and the next run (SubscriptionsReconcileJob, every 10 minutes) goes on. Step 3 is what
// protects the former owner, because a detached method can never be charged again, so it is done also when
// step 1 fails.
//
// Two runs never work on a record at once: each holds a lease of the record, and looks at it again before
// every write to the provider. A run that lost it, or whose office changed owner again, stops there.
// SC-15: ids, steps and stable codes only in the logs.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { captureException } from '@sentry/nestjs';
import type { ClientSession } from 'mongoose';
import { Clock } from '../common/clock/clock.js';
import { logSafeError } from '../common/errors/log-safe-error.js';
import type {
  OfficeMembersSource,
  PresentOwner,
} from '../offices/contracts/office-members.source.js';
import type { OfficeOwnerChangeListener } from '../offices/contracts/office-owner-change.listener.js';
import { OfficeOwnerChangeRegistry } from '../offices/office-owner-change.registry.js';
import { PaymentGateway } from '../payments/payment-gateway.js';
import { classifyOpenCheckout } from './domain/checkout-guard.js';
import {
  isNothingLeft,
  isOverdue,
  isStoredCopyBehind,
  leftToRelease,
  type ReleaseWork,
} from './domain/payer-release.js';
import { OFFICE_MEMBERS_SOURCE } from './ports/office-members.source.js';
import type { StoredSubscription } from './stored-subscription.js';
import { SubscriptionsRepository } from './subscriptions.repository.js';
import { SubscriptionsService } from './subscriptions.service.js';

/** How the repair is named in jobexecutions, in the logs and in Sentry. */
export const PAYER_RELEASE_JOB = 'subscriptions-payer-release';

/**
 * How long a run holds a record from its last look at it. Longer than one call of the payment port can
 * last: at most three requests of STRIPE_WORST_CASE_MS each. A spec holds the two together.
 */
export const RELEASE_LEASE_MS = 2 * 60 * 1000;
/** Reads in one run: a checkout, the work, what the provider left behind, and the one that confirms. */
const MAX_PASSES = 5;
/** An office that changes owner again during a run is released for the newer change too. */
const MAX_ROUNDS = 4;
/**
 * A checkout that the transaction of the change could not see was stored while it was open. A
 * transaction lives for one minute at most.
 */
const STRAY_CHECKOUT_MS = 2 * 60 * 1000;
/** Bounds one repair: the ones owed for longest first. */
export const RELEASE_BATCH_SIZE = 100;

/** The run no longer holds the record, or the office changed owner again: it stops. Not a failure. */
class ReleaseOvertakenError extends Error {}

/** What keeps a release from finishing, as a stable code (SC-15). */
class ReleaseNotFinishedError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ReleaseNotFinishedError';
  }
}

/** Its name is all that Sentry shows of it (AR-47). */
class PayerReleaseOverdueError extends Error {
  override readonly name = 'PayerReleaseOverdueError';
}

/** One run over one record. */
interface Run {
  readonly id: string;
  readonly token: string;
  /** The mark it works for. */
  readonly since: Date;
}

/** What a read of the provider shows. */
interface Left {
  readonly work: ReleaseWork;
  /** Our own record does not say yet what the provider does. */
  readonly behind: boolean;
  /** Why the subscription or the customer could not be read; undefined when both were. */
  readonly unread: unknown;
}

export interface ReleaseRepair {
  /** Offices whose release was owed and is finished. */
  readonly finished: number;
  /** Offices whose release is still owed. */
  readonly owed: number;
}

@Injectable()
export class PayerReleaseService implements OfficeOwnerChangeListener {
  private readonly logger = new Logger(PayerReleaseService.name);

  constructor(
    registry: OfficeOwnerChangeRegistry,
    private readonly subscriptions: SubscriptionsRepository,
    private readonly sync: SubscriptionsService,
    private readonly gateway: PaymentGateway, // AR-10
    @Inject(OFFICE_MEMBERS_SOURCE) private readonly members: OfficeMembersSource,
    private readonly clock: Clock, // AR-24
  ) {
    registry.register(this);
  }

  /**
   * The instant is read here, at the end of the transaction, and not when the request came: a payment
   * method saved while the transaction waited is still the former owner's.
   */
  async ownerChanging(officeId: string, session: ClientSession): Promise<void> {
    await this.subscriptions.markReleaseOwed(officeId, this.clock.now(), session);
  }

  /** Releases the former payer of the office, now. Never throws; true when nothing is owed any more. */
  async ownerChanged(officeId: string): Promise<boolean> {
    try {
      const tried = new Set<string>();
      for (let round = 0; round < MAX_ROUNDS; round += 1) {
        // Read again each time: a run may mark one more record, or meet a newer change.
        const owed = await this.subscriptions.findReleaseOwed(officeId);
        if (owed.length === 0) return true;
        const next = owed.filter(({ id }) => !tried.has(id));
        if (next.length === 0) return false;
        for (const { id } of next) if (!(await this.release(id))) tried.add(id);
      }
      return (await this.subscriptions.findReleaseOwed(officeId)).length === 0;
    } catch (error) {
      // The mark is stored, so the repair finds it.
      this.logger.warn(`Payer release of office ${officeId} stopped: ${logSafeError(error)}`);
      return false;
    }
  }

  async anyOwed(): Promise<boolean> {
    return (await this.subscriptions.findOfficesOwingRelease(1)).length > 0;
  }

  /** Tries again every release that is owed. It begins no office after `until`. */
  async repair(until: Date): Promise<ReleaseRepair> {
    let finished = 0;
    let owed = 0;
    for (const officeId of await this.subscriptions.findOfficesOwingRelease(RELEASE_BATCH_SIZE)) {
      const inTime = this.clock.now().getTime() < until.getTime();
      if (inTime && (await this.ownerChanged(officeId))) finished += 1;
      else owed += 1;
    }
    return { finished, owed };
  }

  /** One run over one record. True when the office changed owner again meanwhile. */
  private async release(id: string): Promise<boolean> {
    const token = randomUUID();
    const record = await this.subscriptions.takeReleaseLease(
      id,
      token,
      this.clock.now(),
      this.leaseEnd(),
    );
    // Somebody else is releasing it, or it is done.
    if (record === null || record.releaseOwedSince === null) return false;
    const run: Run = { id, token, since: record.releaseOwedSince };
    try {
      await this.carryOut(run, record);
      return false;
    } catch (error) {
      if (error instanceof ReleaseOvertakenError) return true;
      this.report(run, error);
      return false;
    } finally {
      // Without it the lease ends by itself.
      await this.subscriptions.returnReleaseLease(id, token).catch(() => undefined);
    }
  }

  private async carryOut(run: Run, leased: StoredSubscription): Promise<void> {
    const officeId = leased.officeId ?? '';
    // Read after the mark, so it is the owner of that change or of a newer one, which overtakes this run.
    const owner = await this.members.presentOwner(officeId);
    await this.look(run);
    await this.subscriptions.markStrayReleaseOwed(
      officeId,
      owner?.accountId ?? null,
      run.since,
      new Date(run.since.getTime() + STRAY_CHECKOUT_MS),
    );

    let failure: unknown;
    for (let pass = 1; ; pass += 1) {
      const record = await this.subscriptions.findById(run.id);
      if (record === null) return; // a checkout the provider told us meanwhile that expired
      if (record.stripeSubscriptionId === null) {
        // Step 2. One that was paid in that instant is a subscription now, and goes on with step 1.
        if (pass === MAX_PASSES) throw new ReleaseNotFinishedError('CHECKOUT_NOT_READ');
        if (await this.closeCheckout(run, record)) return;
        continue;
      }
      const left = await this.whatIsLeft(run, record, owner?.accountId ?? null);
      const hopeless = left.work.legacySource
        ? new ReleaseNotFinishedError('LEGACY_SOURCE') // only a person can remove it
        : left.unread;
      if (hopeless !== undefined) {
        await this.doWhatIsLeft(run, record, left, owner);
        throw hopeless;
      }
      if (isNothingLeft(left.work) && !left.behind) break;
      if (pass === MAX_PASSES) throw failure ?? new ReleaseNotFinishedError('NOT_CONFIRMED');
      failure = await this.doWhatIsLeft(run, record, left, owner);
    }

    // Step 4. After a newer change this matches nothing, and that change stays owed.
    if (!(await this.subscriptions.finishRelease(run.id, run.token, run.since))) {
      throw new ReleaseOvertakenError();
    }
    this.logger.log(`Subscription ${run.id}: the former payer was released (BR-012-31)`);
  }

  /**
   * What the provider still shows of the former payer. The subscription and the customer are read apart:
   * one that cannot be read does not keep the other's part from being done, and the release stays owed.
   */
  private async whatIsLeft(
    run: Run,
    { stripeSubscriptionId, stripeCustomerId, firstPaidAt, ...record }: StoredSubscription,
    ownerId: string | null,
  ): Promise<Left> {
    let unread: unknown;
    const read = async <T>(id: string | null, ask: (id: string) => Promise<T>) => {
      try {
        return id === null ? null : await ask(id);
      } catch (error) {
        unread ??= error;
        return null;
      }
    };
    const subscription = await read(stripeSubscriptionId, (id) =>
      this.gateway.retrieveSubscription(id),
    );
    // Its first payment is being decided: it becomes a plan in effect, or nothing.
    if (subscription?.status === 'incomplete') {
      throw new ReleaseNotFinishedError('CHECKOUT_UNDER_WAY');
    }
    const customer = await read(stripeCustomerId, (id) => this.gateway.retrieveCustomer(id));
    return {
      unread,
      behind: subscription !== null && isStoredCopyBehind(record, subscription),
      work: leftToRelease({
        subscription,
        customer,
        ownerId,
        changedAt: run.since,
        firstPaidAt,
      }),
    };
  }

  /**
   * Step 2: true when nothing of the record is left. False when the buyer paid it meanwhile: it was then
   * read through the normal sync. A creation still under way is never removed: its request looks at the
   * mark before it stores the session, and closes it itself.
   */
  private async closeCheckout(run: Run, record: StoredSubscription): Promise<boolean> {
    const open = classifyOpenCheckout(record, this.clock.now());
    if (open.state === 'in_flight') throw new ReleaseNotFinishedError('CHECKOUT_UNDER_WAY');
    if (open.state === 'replaceable') {
      const { checkoutSessionId } = open;
      await this.look(run);
      await this.gateway.expireCheckoutSession(checkoutSessionId);
      const session = await this.gateway.retrieveCheckoutSession(checkoutSessionId);
      if (session.state === 'complete' && session.subscriptionId !== null) {
        await this.sync.recoverCheckout(record.id, session.subscriptionId);
        return false;
      }
      if (session.state !== 'expired') throw new ReleaseNotFinishedError('CHECKOUT_NOT_CLOSED');
    }
    await this.look(run);
    await this.subscriptions.deletePendingById(record.id);
    return true;
  }

  /**
   * Steps 1 and 3, in this order. A call that fails does not stop the next ones: the renewal that could
   * not be stopped has no card to charge once that is gone. Answers the first failure; the next read says
   * what is really left.
   */
  private async doWhatIsLeft(
    run: Run,
    record: StoredSubscription,
    { work, behind }: Left,
    owner: PresentOwner | null,
  ): Promise<unknown> {
    let failure: unknown;
    const step = async (act: () => Promise<unknown>) => {
      await this.look(run);
      try {
        await act();
      } catch (error) {
        failure ??= error;
      }
    };
    const { stripeSubscriptionId: subscriptionId, stripeCustomerId: customerId } = record;
    if (subscriptionId !== null) {
      if (work.stopRenewal) {
        // The provider refuses to stop a subscription that a schedule still manages. A key that repeats
        // would answer what an earlier attempt answered, so every call has its own.
        await step(() =>
          this.gateway.releaseScheduledChange(subscriptionId, `release:${randomUUID()}`),
        );
        await step(() =>
          this.gateway.setCancelAtPeriodEnd({
            subscriptionId,
            cancel: true,
            idempotencyKey: `release:${randomUUID()}`,
          }),
        );
      }
      if (work.clearSubscriptionDefault) {
        await step(() => this.gateway.clearSubscriptionPaymentMethod(subscriptionId));
      }
    }
    for (const methodId of work.detach)
      await step(() => this.gateway.detachPaymentMethod(methodId));
    if (customerId !== null) {
      if (work.clearCustomerDefault) {
        await step(() => this.gateway.updateCustomer(customerId, { defaultPaymentMethodId: null }));
      }
      if (work.writeOwner)
        await step(() => this.gateway.updateCustomer(customerId, { holder: owner }));
    }
    // Our record must say what the provider does now: the plan page and the next request read it.
    if (work.stopRenewal || behind) await step(() => this.sync.refresh(record.id));
    return failure;
  }

  /** Before every write: the lease is ours and nobody changed the owner again. It then lasts longer. */
  private async look({ id, token, since }: Run): Promise<void> {
    if (!(await this.subscriptions.keepReleaseLease(id, token, since, this.leaseEnd()))) {
      throw new ReleaseOvertakenError();
    }
  }

  private leaseEnd(): Date {
    return new Date(this.clock.now().getTime() + RELEASE_LEASE_MS);
  }

  /**
   * A release that did not finish is tried again, so it is a warning; after one hour a renewal may have
   * been charged to the former owner, so somebody must look: an error, also in Sentry (AR-47).
   */
  private report({ id, since }: Run, error: unknown): void {
    const code = logSafeError(error);
    const text = `Subscription ${id}: the release of the former payer is not finished: ${code}`;
    if (!isOverdue(since, this.clock.now())) {
      this.logger.warn(text);
      return;
    }
    this.logger.error(`${text}. Owed since ${since.toISOString()} (runbook stripe-billing.md)`);
    // Our own error: the provider's may carry what a person typed (SC-15).
    captureException(new PayerReleaseOverdueError(code), { tags: { jobName: PAYER_RELEASE_JOB } });
  }
}
