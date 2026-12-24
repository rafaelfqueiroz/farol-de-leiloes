// AR-08: the only file that touches the reminder model. Reminders are the account's own data
// (SPEC-002 BR-002-02): request paths are scoped to the request's account by
// AccountScopedRepository; the scheduler, which delivers every account's due reminders, uses the
// explicitly named cross-account methods (AR-12) and delivers each only to its own account
// (BR-002-29).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model, Types } from 'mongoose';
import { AccountScopedRepository, EXPORT_PAGE_SIZE } from '../access/account-scoped.repository.js';
import type { AccessContext } from '../access/access-context.js';
import { isObjectIdString } from '../access/owner-filter.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { DomainError } from '../common/errors/domain-error.js';
import { skipOf, type PageRequest } from '../common/pagination/paginated.js';
import type { PopulatedReminder, ReminderAuction } from './interfaces/reminder.interface.js';
import { ReminderCancelReason, ReminderEntity, ReminderState } from './schemas/reminder.schema.js';

/** A reminder of the export: its auction reduced to the code. */
export type ExportedReminder = Omit<ReminderRecord, 'auction'> & {
  auction: { code?: string } | null;
};

/** A reminder as stored, its auction not populated. */
export interface ReminderRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  auction: Types.ObjectId;
  description?: string;
  createdAt: Date;
  // SPEC-007 BR-007-17. `auctionCode` is absent only on a fixed-time reminder whose auction was
  // already gone when a migration resolved it (0017, 0019).
  auctionCode?: string;
  roundLabel?: string | null;
  dateAt?: Date | null;
  leadMinutes?: number | null;
  sendAt: Date;
  state: ReminderState;
  cancelReason?: ReminderCancelReason | null;
  sentAt?: Date | null;
  attempts?: number;
  // #157: the delivery's claim; absent on a row no delivery has touched.
  leaseUntil?: Date | null;
  claimToken?: string | null;
  nextAttemptAt?: Date | null;
}

/** What a settled claim, or a date sync, writes. */
export type ReminderSettlement = Partial<
  Pick<ReminderRecord, 'state' | 'sentAt' | 'cancelReason' | 'dateAt' | 'sendAt' | 'nextAttemptAt'>
>;

/** Where a read of the due reminders stopped: the send time and id of the last one. */
export interface DueCursor {
  sendAt: Date;
  _id: Types.ObjectId;
}

/**
 * The condition of "still scheduled" on a write (BR-007-20): SCHEDULED, so not held by a delivery
 * (SENDING) nor ended. The one condition every change and delete of a request carries, so a
 * reminder the scheduler took in between is not touched.
 */
export const STILL_SCHEDULED = { state: { $eq: ReminderState.SCHEDULED } };

/** Not ended yet: scheduled, or held by a delivery (whose settle then finds it cancelled). */
const NOT_ENDED = serverOperators({ $in: [ReminderState.SCHEDULED, ReminderState.SENDING] });

@Injectable()
export class RemindersRepository extends AccountScopedRepository<ReminderRecord> {
  private readonly reminders: Model<ReminderEntity>;

  constructor(@InjectModel(ReminderEntity.name) model: Model<ReminderEntity>) {
    super(model as unknown as Model<ReminderRecord>, 'REMINDER_NOT_FOUND');
    this.reminders = model;
  }

  /**
   * How many reminders the account holds that are still to be sent: SCHEDULED, or SENDING (still
   * pending until it ends), by `state` alone (AR-28 contract: the legacy `status` a SENDING row may
   * keep is not read). The count behind the limit (AR-15, AR-43).
   */
  countScheduled(ctx: AccessContext): Promise<number> {
    return this.count(ctx, {
      state: serverOperators({ $in: [ReminderState.SCHEDULED, ReminderState.SENDING] }),
    });
  }

  /**
   * How many of the account's reminder records were created after `since`, whatever their state now
   * (served by the index on `userId`). The count behind the 24-hour limit (AR-15, AR-43).
   */
  countCreatedSince(ctx: AccessContext, since: Date): Promise<number> {
    return this.count(ctx, { createdAt: serverOperators({ $gt: since }) });
  }

  /** The account's reminders waiting to be sent: SCHEDULED, not the ones being sent now. */
  countAwaitingSend(ctx: AccessContext): Promise<number> {
    return this.count(ctx, STILL_SCHEDULED);
  }

  /**
   * SPEC-008 BR-008-06: cancels the account's reminders waiting to be sent, with the reason, on the
   * transaction that turns reminder e-mails off. One being sent (SENDING) is left to its delivery,
   * which checks the preference before it sends. Answers how many.
   */
  async cancelScheduledForEmailsOff(ctx: AccessContext, session: ClientSession): Promise<number> {
    if (ctx.readOnly) throw new DomainError('FORBIDDEN');
    const result = await this.reminders
      .updateMany(
        this.ownedBy(ctx, STILL_SCHEDULED),
        {
          $set: {
            state: ReminderState.CANCELLED,
            cancelReason: ReminderCancelReason.REMINDER_EMAILS_OFF,
          },
        },
        { session },
      )
      .exec();
    return result.modifiedCount;
  }

  /** AR-35: one page of the account's reminders with their auctions, soonest first. */
  findPopulatedPage(ctx: AccessContext, page: PageRequest): Promise<PopulatedReminder[]> {
    return this.reminders
      .find(this.ownedBy(ctx))
      .populate<{ auction: ReminderAuction }>('auction')
      .sort({ sendAt: 1, _id: 1 })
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
        .sort({ sendAt: 1, _id: 1 })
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
   * each delivered to its own account. Due is SCHEDULED (or SENDING under a claim whose lease ran
   * out) with `sendAt <= now` (the `{ state, sendAt }` index serves it), and not deferred
   * (`nextAttemptAt`). With `after`, only those behind it in the same order, so a drain reads each
   * one once, whatever became of the ones before (BR-008-30).
   */
  findDueAcrossAccounts(now: Date, limit: number, after?: DueCursor): Promise<PopulatedReminder[]> {
    const due = this.dueFilter(now);
    const filter =
      after === undefined
        ? due
        : {
            ...due,
            $and: [
              ...due.$and,
              {
                $or: [
                  { sendAt: serverOperators({ $gt: after.sendAt }) },
                  { sendAt: { $eq: after.sendAt }, _id: serverOperators({ $gt: after._id }) },
                ],
              },
            ],
          };
    return (
      this.reminders
        .find(filter)
        // Oldest due first: a backlog is worked off in order and no reminder waits behind newer ones.
        .sort({ sendAt: 1, _id: 1 })
        .populate<{ auction: ReminderAuction }>('auction')
        .limit(limit)
        .exec()
    );
  }

  private dueFilter(now: Date) {
    return {
      state: NOT_ENDED,
      sendAt: serverOperators({ $lte: now }),
      $and: [
        // Absent, null or past: a deferred reminder (unconfirmed owner) waits for its time.
        { nextAttemptAt: serverOperators({ $not: { $gt: now } }) },
        // Free, or held by a claim whose lease ran out (a sender that died, #157).
        {
          $or: [
            { state: { $eq: ReminderState.SCHEDULED } },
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
          // A cancellation in between (a closure, a reactivation) ended it: its word stands.
          state: ReminderState.SENDING,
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
        ...(afterId === null ? {} : { _id: serverOperators({ $gt: afterId }) }),
      },
      { sort: { _id: 1 }, limit },
    );
  }

  /**
   * AR-12 / BR-007-18: CROSS-ACCOUNT, for the date sync only: applies `changes` to a reminder that is
   * still SCHEDULED and still as it was READ: the same date, lead time and send time (a delivery or
   * an edit in between wins, so `sendAt` keeps equalling `dateAt - leadMinutes`). Answers whether
   * it was applied.
   */
  async updateScheduledAcrossAccounts(
    read: Pick<ReminderRecord, '_id' | 'dateAt' | 'leadMinutes' | 'sendAt'>,
    changes: ReminderSettlement,
  ): Promise<boolean> {
    const result = await this.reminders
      .updateOne(
        {
          _id: { $eq: read._id.toString() },
          state: ReminderState.SCHEDULED,
          dateAt: { $eq: read.dateAt ?? null },
          leadMinutes: { $eq: read.leadMinutes ?? null },
          sendAt: { $eq: read.sendAt },
        },
        { $set: changes },
      )
      .exec();
    return result.modifiedCount === 1;
  }

  /**
   * AR-12 / SPEC-010 BR-010-14: JOB ONLY (closure and purge). Cancels every reminder of one closed
   * account that has not ended (SCHEDULED, or SENDING: that delivery's settle then writes nothing)
   * so the due query never selects it again; rows stay for the purge to delete. Idempotent. Answers
   * how many it cancelled.
   */
  cancelPendingOfAccountByJob(accountId: string): Promise<number> {
    return this.updateAcrossAccountsForJob(
      { userId: { $eq: accountId }, state: NOT_ENDED },
      { state: ReminderState.CANCELLED },
    );
  }

  /**
   * AR-12 / SPEC-009 BR-009-17: JOB-LIKE (the account administration's reactivation). Cancels the
   * not-ended reminders of one account whose time has already come (`sendAt <= now`), so none that
   * fell due while the account was deactivated is sent late once it is active again; reminders of the
   * future stay. Idempotent. Answers how many it cancelled.
   */
  cancelDueOfAccountByJob(accountId: string, now: Date): Promise<number> {
    return this.updateAcrossAccountsForJob(
      {
        userId: { $eq: accountId },
        state: NOT_ENDED,
        sendAt: serverOperators({ $lte: now }),
      },
      { state: ReminderState.CANCELLED },
    );
  }
}
