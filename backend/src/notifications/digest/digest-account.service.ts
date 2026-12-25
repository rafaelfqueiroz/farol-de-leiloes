// SPEC-008 BR-008-23..28, BR-008-31..33, ADR-006 (#8): one account's digest, from the claim to the
// delivery log:
//
//   1. claim the account's row (one caller wins);
//   2. compose;
//   3. renew the lease by the claim's token, then send (claim lost: send nothing);
//   4. commit in ONE transaction what was told: the row and each filter's memory;
//   5. write the delivery log.
//
// The send is outside every transaction. A process that dies between 3 and 4 leaves the lease to
// expire, and the digest is sent again: a repeated message, never a lost one. Nothing of the account
// (id, address, names, codes) is logged (SC-15).
import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { PropertyChangeService } from '../../auctions/changes/property-change.service.js';
import { AuctionsService } from '../../auctions/auctions.service.js';
import { brasiliaToday } from '../../common/clock/brasilia-time.js';
import { Clock } from '../../common/clock/clock.js';
import { jobErrorCode } from '../../common/services/job-error-code.js';
import { EmailService } from '../../email/email.service.js';
import type { MailReceipt } from '../../email/mailer.js';
import { NotificationLogService } from '../../reminders/notification-log.service.js';
import { SavedFilterAlertsJobWriter } from '../../saved-filters/saved-filter-alerts-job-writer.service.js';
import { UsersService } from '../../users/users.service.js';
import {
  afterDigestFailure,
  DIGEST_MAX_ATTEMPTS,
  type DigestFailureKind,
  digestFailureKind,
  leaseUntil,
} from '../domain/digest-attempt.js';
import { skipsToPresent } from '../domain/digest-policy.js';
import {
  type Composition,
  DigestComposer,
  type FilterMemoryWrite,
} from './digest-composer.service.js';
import {
  type DigestDeliveryRecord,
  DigestDeliveriesRepository,
} from './digest-deliveries.repository.js';
import { type DigestRunRecord, DigestRunsRepository } from './digest-runs.repository.js';
import { DigestWindow } from './digest-window.js';
import type { DigestDeliveryOutcome } from './schemas/digest-delivery.schema.js';

/** A commit that failed is made again at once this many times (ADR-006). */
export const DIGEST_COMMIT_RETRIES = 3;

/**
 * How one account ended. SKIPPED: a closed or unknown account. NOT_CLAIMED: the row was not to be
 * taken. LOST: another caller took the claim before the send. UNSAVED: sent, and the commit failed;
 * it is sent again when the lease expires.
 */
export type DigestAccountResult =
  | DigestDeliveryOutcome
  | 'RETRY'
  | 'FAILED'
  | 'QUOTA'
  | 'LOST'
  | 'UNSAVED'
  | 'SKIPPED'
  | 'NOT_CLAIMED';

interface Claimed {
  accountId: string;
  token: string;
  run: DigestRunRecord;
  row: DigestDeliveryRecord;
}

@Injectable()
export class DigestAccountService {
  private readonly logger = new Logger(DigestAccountService.name);

  constructor(
    private readonly deliveries: DigestDeliveriesRepository,
    private readonly runs: DigestRunsRepository,
    private readonly composer: DigestComposer,
    private readonly users: UsersService,
    private readonly email: EmailService,
    private readonly log: NotificationLogService,
    private readonly memories: SavedFilterAlertsJobWriter,
    private readonly changes: PropertyChangeService,
    private readonly auctions: AuctionsService,
    private readonly clock: Clock,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  /** What the accounts of one tick share; `after`: the end of the previous finished run. */
  changeWindow(after: Date | null, upTo: Date): DigestWindow {
    return new DigestWindow(
      {
        changes: this.changes,
        auctions: this.auctions,
        primedUpTo: async () => (await this.runs.findLatestPrime())?.upTo ?? null,
      },
      after,
      upTo,
    );
  }

  /** AR-12: JOB ONLY. One account's digest for the run. It rejects only if it cannot be recorded. */
  async deliver(
    accountId: string,
    run: DigestRunRecord,
    window: DigestWindow,
  ): Promise<DigestAccountResult> {
    const account = await this.users.findById(accountId);
    const now = this.clock.now();
    // A closed account is going away (SPEC-010): no row is made for it, and one it has is not left
    // pending.
    if (!account || account.status === 'closed') {
      await this.deliveries.closePendingByJob(accountId, now);
      return 'SKIPPED';
    }
    const token = randomUUID();
    const row = await this.deliveries.claimByJob(accountId, {
      kind: run.kind,
      day: run.day,
      upTo: run.upTo,
      importRunId: run.importRunId,
      token,
      now,
      leaseUntil: leaseUntil(now),
    });
    if (!row) return 'NOT_CLAIMED';
    const claimed: Claimed = { accountId, token, run, row };

    // A claim over and over without an end (the process dies each time) is given up.
    if (row.attempts > DIGEST_MAX_ATTEMPTS) return this.giveUp(claimed, undefined);

    let composed: Composition | undefined;
    let recipient: string | undefined;
    let receipt: MailReceipt;
    try {
      composed = await this.composer.compose(accountId, row, run, window);
      if (run.kind === 'PRIME') return await this.done(claimed, composed, 'PRIMED');
      if (!composed.message) {
        return await this.done(claimed, composed, composed.eligible ? 'EMPTY' : 'NOT_ELIGIBLE');
      }
      const renewed = leaseUntil(this.clock.now());
      if (!(await this.deliveries.renewLeaseByJob(accountId, token, renewed))) return 'LOST';
      // BR-008-10: the address and the account's standing as they are at the send.
      const current = await this.users.findById(accountId);
      if (!current || (current.status ?? 'active') !== 'active' || !current.emailVerified) {
        return await this.done(claimed, composed, 'NOT_ELIGIBLE');
      }
      recipient = current.email;
      receipt = await this.email.sendDigestEmail(recipient, composed.message);
    } catch (error) {
      return this.failed(claimed, error, composed?.memories, recipient);
    }

    let saved: DigestAccountResult = 'UNSAVED';
    try {
      saved = await this.done(claimed, composed, 'SENT');
    } catch (error) {
      this.logger.error(`Digest sent and not recorded: ${jobErrorCode(error)}`);
    }
    await this.log.recordAccountEmailByJob(accountId, {
      eventType: 'DAILY_DIGEST',
      recipient,
      success: true,
      senderMessageId: receipt.messageId,
    });
    return saved;
  }

  /** ADR-006: the row and the memories together, tried again at once when the commit fails. */
  private async commit(
    memories: readonly FilterMemoryWrite[],
    accountId: string,
    settle: (session: ClientSession) => Promise<boolean>,
  ): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.connection.transaction(async (session) => {
          // Lost claim: its new owner writes the memories.
          if (!(await settle(session))) return;
          for (const { filterId, baselineAt, memory } of memories) {
            await this.memories.saveByJob(session, accountId, filterId, baselineAt, memory);
          }
        });
        return;
      } catch (error) {
        if (attempt >= DIGEST_COMMIT_RETRIES) throw error;
      }
    }
  }

  private async done(
    { accountId, token, run }: Claimed,
    composed: Composition,
    outcome: DigestDeliveryOutcome,
  ): Promise<DigestDeliveryOutcome> {
    // A first run sends nothing, so the day stays free for that day's digest (BR-008-23).
    const day = run.kind === 'PRIME' ? null : run.day;
    await this.commit(composed.memories, accountId, (session) =>
      this.deliveries.completeByJob(
        accountId,
        token,
        { outcome, cutoffAt: run.upTo, day },
        session,
      ),
    );
    return outcome;
  }

  /** `memories`: what was composed; undefined when nothing was. */
  private async giveUp(
    { accountId, token, run, row }: Claimed,
    memories: readonly FilterMemoryWrite[] | undefined,
  ): Promise<'FAILED'> {
    // A first run that could not record an account counts no failed day against it.
    const priming = run.kind === 'PRIME';
    const skip = !priming && skipsToPresent(row.failedDays);
    await this.commit(skip ? (memories ?? []) : [], accountId, (session) =>
      this.deliveries.failByJob(
        accountId,
        token,
        {
          failedDays: priming ? 0 : row.failedDays + 1,
          ...(skip ? { skipTo: run.upTo, memoryBehind: !memories } : {}),
          day: priming ? null : run.day,
        },
        session,
      ),
    );
    return 'FAILED';
  }

  /** BR-008-31, BR-008-32: an attempt that did not send. */
  private async failed(
    claimed: Claimed,
    error: unknown,
    memories: readonly FilterMemoryWrite[] | undefined,
    recipient: string | undefined,
  ): Promise<DigestAccountResult> {
    const { accountId, token, row } = claimed;
    const kind: DigestFailureKind = digestFailureKind(error);
    this.logger.warn(`Digest attempt did not send: ${kind} (${jobErrorCode(error)})`);
    // No turn under the send rate is no attempt to write to anyone.
    if (recipient !== undefined && kind !== 'WAIT') {
      await this.log.recordAccountEmailByJob(accountId, {
        eventType: 'DAILY_DIGEST',
        recipient,
        success: false,
        error,
      });
    }
    const now = this.clock.now();
    const next = afterDigestFailure(kind, row.attempts, now, brasiliaToday(this.clock));
    if (next.state === 'FAILED') return this.giveUp(claimed, memories);
    await this.deliveries.retryByJob(accountId, token, next.nextAttemptAt, next.countsAttempt);
    return kind === 'QUOTA' ? 'QUOTA' : 'RETRY';
  }
}
