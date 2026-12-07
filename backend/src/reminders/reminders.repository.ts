// AR-08: the only file that touches the reminder model. Reminders are the account's own data
// (SPEC-002 BR-002-02): request paths are scoped to the request's account by
// AccountScopedRepository; the scheduler, which delivers every account's due reminders, uses the
// explicitly named cross-account methods (AR-12) and delivers each only to its own account
// (BR-002-29).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import { AccountScopedRepository, EXPORT_PAGE_SIZE } from '../access/account-scoped.repository.js';
import type { AccessContext } from '../access/access-context.js';
import { isObjectIdString } from '../access/owner-filter.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { skipOf, type PageRequest } from '../common/pagination/paginated.js';
import type { PopulatedReminder, ReminderAuction } from './interfaces/reminder.interface.js';
import {
  ReminderCancelReason,
  ReminderChannel,
  ReminderEntity,
  ReminderState,
  ReminderStatus,
} from './schemas/reminder.schema.js';

/** A reminder of the export: its auction reduced to the code. */
export type ExportedReminder = Omit<ReminderRecord, 'auction'> & {
  auction: { code?: string } | null;
};

/** A reminder as stored, its auction not populated. */
export interface ReminderRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  auction: Types.ObjectId;
  channel: ReminderChannel;
  scheduledAt: Date;
  description?: string;
  status: ReminderStatus;
  createdAt: Date;
  // SPEC-007 BR-007-17. Absent on a row the previous release wrote after the migration (AR-28).
  auctionCode?: string;
  roundLabel?: string | null;
  dateAt?: Date | null;
  leadMinutes?: number | null;
  sendAt?: Date;
  state?: ReminderState;
  cancelReason?: ReminderCancelReason | null;
  sentAt?: Date | null;
  attempts?: number;
  // #157: the delivery's claim; absent on a row no delivery has touched.
  leaseUntil?: Date | null;
  claimToken?: string | null;
  nextAttemptAt?: Date | null;
}

/** What a settled claim, or a date sync, writes (the state always with its legacy status, AR-28). */
export type ReminderSettlement = Partial<
  Pick<
    ReminderRecord,
    | 'state'
    | 'status'
    | 'sentAt'
    | 'cancelReason'
    | 'dateAt'
    | 'sendAt'
    | 'scheduledAt'
    | 'nextAttemptAt'
  >
>;

/**
 * The condition of "still scheduled" on a write (BR-007-20): the legacy status is PENDING (which
 * the previous release also reads) and no delivery holds it (SENDING). A row without `state` (the
 * previous release's) is scheduled too. The one condition every change and delete of a request
 * carries, so a reminder the scheduler took in between is not touched.
 */
export const STILL_SCHEDULED = {
  status: { $eq: ReminderStatus.PENDING },
  state: serverOperators({ $ne: ReminderState.SENDING }),
};

/** AR-28: the state and its legacy status, always written together. */
function endedAs(
  state: ReminderState.CANCELLED | ReminderState.SENT,
  sentAt?: Date,
): Pick<ReminderRecord, 'state' | 'status'> & { sentAt?: Date } {
  const status = state === ReminderState.SENT ? ReminderStatus.SENT : ReminderStatus.CANCELLED;
  return sentAt === undefined ? { state, status } : { state, status, sentAt };
}

@Injectable()
export class RemindersRepository extends AccountScopedRepository<ReminderRecord> {
  private readonly reminders: Model<ReminderEntity>;

  constructor(@InjectModel(ReminderEntity.name) model: Model<ReminderEntity>) {
    super(model as unknown as Model<ReminderRecord>, 'REMINDER_NOT_FOUND');
    this.reminders = model;
  }

  /**
   * How many reminders the account holds that are still to be sent: SCHEDULED, or SENDING (still
   * pending until it ends), by the legacy status too (AR-28: a row the previous release finished
   * does not count, and one it wrote, with no `state`, does). The count behind the limit (AR-15).
   */
  countScheduled(ctx: AccessContext): Promise<number> {
    return this.count(ctx, {
      status: { $eq: ReminderStatus.PENDING },
      state: serverOperators({ $in: [ReminderState.SCHEDULED, ReminderState.SENDING, null] }),
    });
  }

  /** AR-35: one page of the account's reminders with their auctions, soonest first. */
  findPopulatedPage(ctx: AccessContext, page: PageRequest): Promise<PopulatedReminder[]> {
    return this.reminders
      .find(this.ownedBy(ctx))
      .populate<{ auction: ReminderAuction }>('auction')
      .sort({ scheduledAt: 1, _id: 1 })
      .skip(skipOf(page))
      .limit(page.pageSize)
      .exec();
  }

  /** One of the account's reminders with its auction, or null (another account's, missing). */
  async findPopulatedById(ctx: AccessContext, id: string): Promise<PopulatedReminder | null> {
    if (!isObjectIdString(id)) return null;
    return this.reminders
      .findOne(this.ownedBy(ctx, { _id: { $eq: id } }))
      .populate<{ auction: ReminderAuction }>('auction')
      .exec();
  }

  /**
   * SPEC-010 BR-010-08: every reminder of the account with the code of its auction (and nothing
   * else of it), soonest first, for the export. Scoped to the request's account like every read.
   */
  async findAllForExport(
    ctx: AccessContext,
    limit?: number,
  ): Promise<{ items: ExportedReminder[]; total: number }> {
    const read = (skip: number, take: number) =>
      this.reminders
        .find(this.ownedBy(ctx))
        .populate<{ auction: { code?: string } | null }>('auction', 'code')
        .sort({ scheduledAt: 1, _id: 1 })
        .skip(skip)
        .limit(take)
        .lean()
        .exec() as unknown as Promise<ExportedReminder[]>;
    if (limit !== undefined) {
      const [items, total] = await Promise.all([read(0, limit), this.count(ctx)]);
      return { items, total };
    }
    // Complete, but in pages: no single query is unbounded.
    const items: ExportedReminder[] = [];
    for (let skip = 0; ; skip += EXPORT_PAGE_SIZE) {
      const page = await read(skip, EXPORT_PAGE_SIZE);
      items.push(...page);
      if (page.length < EXPORT_PAGE_SIZE) break;
    }
    return { items, total: items.length };
  }

  /**
   * AR-12 / AR-31 / SPEC-010 BR-010-15: JOB ONLY. Deletes every reminder of one closed account;
   * idempotent. Never called from a request.
   */
  purgeAccountByJob(accountId: string): Promise<number> {
    return this.deleteAllOfAccountByJob(accountId);
  }

  /**
   * AR-12 / BR-002-29: CROSS-ACCOUNT, for the reminders scheduler only: the reminders due at `now`,
   * each delivered to its own account. Due is the legacy `status: PENDING` and `scheduledAt <= now`
   * (AR-28: until the contract reconcile the due query stays on the fields the previous release
   * writes), not deferred (`nextAttemptAt`), and not held by a live claim.
   */
  findDueAcrossAccounts(now: Date, limit: number): Promise<PopulatedReminder[]> {
    return (
      this.reminders
        .find(this.dueFilter(now))
        // Oldest due first (the index on scheduledAt serves it): a backlog is worked off in order and
        // no reminder waits behind newer ones.
        .sort({ scheduledAt: 1, _id: 1 })
        .populate<{ auction: ReminderAuction }>('auction')
        .limit(limit)
        .exec()
    );
  }

  private dueFilter(now: Date) {
    return {
      status: ReminderStatus.PENDING,
      scheduledAt: serverOperators({ $lte: now }),
      $and: [
        // Absent, null or past: a deferred reminder (unconfirmed owner) waits for its time.
        { nextAttemptAt: serverOperators({ $not: { $gt: now } }) },
        // Free, or held by a claim whose lease ran out (a sender that died, #157).
        {
          $or: [
            { state: serverOperators({ $ne: ReminderState.SENDING }) },
            { leaseUntil: serverOperators({ $lte: now }) },
          ],
        },
      ],
    };
  }

  /**
   * AR-12 / #157: CROSS-ACCOUNT, for the reminders scheduler only. Claims one due reminder in ONE
   * conditional write (still due and not held by a live claim): SENDING, a lease, this token and
   * one more attempt. Answers the reminder as claimed, with its auction as it is NOW, or null when
   * it is not due any more or another sender holds it. Of two runs at once, one gets it.
   */
  claimDueAcrossAccounts(
    reminderId: string,
    now: Date,
    claim: { token: string; leaseUntil: Date },
  ): Promise<PopulatedReminder | null> {
    return this.reminders
      .findOneAndUpdate(
        { ...this.dueFilter(now), _id: { $eq: reminderId } },
        {
          $set: {
            state: ReminderState.SENDING,
            leaseUntil: claim.leaseUntil,
            claimToken: claim.token,
            nextAttemptAt: null,
          },
          $inc: { attempts: 1 },
        },
        { returnDocument: 'after' },
      )
      .populate<{ auction: ReminderAuction }>('auction')
      .exec();
  }

  /**
   * AR-12 / #157: CROSS-ACCOUNT, for the reminders scheduler only. Ends a claim: applies `changes`
   * and frees the claim, only while this token still holds it (a claim that expired and was taken
   * over writes nothing). `attemptsDelta` -1 gives back the attempt a claim counted when nothing was
   * sent. Answers whether it was applied.
   */
  async settleClaimAcrossAccounts(
    reminderId: string,
    token: string,
    changes: ReminderSettlement,
    attemptsDelta: 0 | -1 = 0,
  ): Promise<boolean> {
    const result = await this.reminders
      .updateOne(
        {
          _id: { $eq: reminderId },
          state: ReminderState.SENDING,
          // AR-28: the previous release cancels by the legacy status alone; its word stands.
          status: ReminderStatus.PENDING,
          claimToken: { $eq: token },
        },
        {
          $set: { ...changes, claimToken: null, leaseUntil: null },
          ...(attemptsDelta === 0 ? {} : { $inc: { attempts: attemptsDelta } }),
        },
      )
      .exec();
    return result.modifiedCount === 1;
  }

  /**
   * AR-12 / BR-007-18: CROSS-ACCOUNT, for the date sync only: of these property numbers, those that
   * have a SCHEDULED reminder.
   */
  async codesWithScheduledRemindersAcrossAccounts(codes: readonly string[]): Promise<string[]> {
    return (await this.reminders
      .distinct('auctionCode', {
        auctionCode: serverOperators({ $in: [...codes] }),
        state: ReminderState.SCHEDULED,
        status: ReminderStatus.PENDING,
      })
      .exec()) as string[];
  }

  /** AR-12 / BR-007-18: CROSS-ACCOUNT, for the date sync only: a page of one property's SCHEDULED reminders. */
  findScheduledOfPropertyAcrossAccounts(
    code: string,
    afterId: string | null,
    limit: number,
  ): Promise<ReminderRecord[]> {
    return this.findAcrossAccountsForJob(
      {
        auctionCode: { $eq: code },
        state: { $eq: ReminderState.SCHEDULED },
        status: { $eq: ReminderStatus.PENDING },
        ...(afterId === null ? {} : { _id: serverOperators({ $gt: afterId }) }),
      },
      { sort: { _id: 1 }, limit },
    );
  }

  /**
   * AR-12 / BR-007-18: CROSS-ACCOUNT, for the date sync only: applies `changes` to a reminder that is
   * still SCHEDULED and still as it was READ: the same date, lead time and send time (a delivery or
   * an edit in between wins, so `sendAt` keeps equalling `dateAt - leadMinutes`, AR-28). Answers
   * whether it was applied.
   */
  async updateScheduledAcrossAccounts(
    read: Pick<ReminderRecord, '_id' | 'dateAt' | 'leadMinutes' | 'scheduledAt'>,
    changes: ReminderSettlement,
  ): Promise<boolean> {
    const result = await this.reminders
      .updateOne(
        {
          _id: { $eq: read._id.toString() },
          state: ReminderState.SCHEDULED,
          status: ReminderStatus.PENDING,
          dateAt: { $eq: read.dateAt ?? null },
          leadMinutes: { $eq: read.leadMinutes ?? null },
          scheduledAt: { $eq: read.scheduledAt },
        },
        { $set: changes },
      )
      .exec();
    return result.modifiedCount === 1;
  }

  /**
   * AR-12 / SPEC-010 BR-010-14: JOB ONLY (closure and purge). Cancels every PENDING reminder of one
   * closed account so the due query never selects it again; rows stay for the purge to delete.
   * Idempotent. Answers how many it cancelled.
   */
  cancelPendingOfAccountByJob(accountId: string): Promise<number> {
    return this.updateAcrossAccountsForJob(
      { userId: { $eq: accountId }, status: { $eq: ReminderStatus.PENDING } },
      endedAs(ReminderState.CANCELLED),
    );
  }

  /**
   * AR-12 / SPEC-009 BR-009-17: JOB-LIKE (the account administration's reactivation). Cancels the
   * PENDING reminders of one account whose time has already come (`scheduledAt <= now`), so none that
   * fell due while the account was deactivated is sent late once it is active again; reminders of the
   * future stay. Idempotent. Answers how many it cancelled.
   */
  cancelDueOfAccountByJob(accountId: string, now: Date): Promise<number> {
    return this.updateAcrossAccountsForJob(
      {
        userId: { $eq: accountId },
        status: { $eq: ReminderStatus.PENDING },
        scheduledAt: serverOperators({ $lte: now }),
      },
      endedAs(ReminderState.CANCELLED),
    );
  }
}
