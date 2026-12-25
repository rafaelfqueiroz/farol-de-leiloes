import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { ReminderState } from './schemas/reminder.schema.js';
import type { NotificationChannel } from './schemas/notification-log.schema.js';
import type { AccessContext } from '../access/access-context.js';
import {
  RemindersRepository,
  STILL_SCHEDULED,
  type DueCursor,
  type ReminderRecord,
  type ReminderSettlement,
} from './reminders.repository.js';
import { NotificationLogService } from './notification-log.service.js';
import { NotificationPreferencesService } from '../notifications/notification-preferences.service.js';
import { AuctionsService } from '../auctions/auctions.service.js';
import { CreateReminderDto } from './dto/create-reminder.dto.js';
import { UpdateReminderDto } from './dto/update-reminder.dto.js';
import { PopulatedReminder, type ReminderAuction } from './interfaces/reminder.interface.js';
import { DomainError } from '../common/errors/domain-error.js';
import businessConfig from '../config/business.config.js';
import { Clock } from '../common/clock/clock.js';
import { isDuplicateKey } from '../common/mongo/duplicate-key.js';
import { type PageRequest, type Paginated, paginated } from '../common/pagination/paginated.js';
import {
  CLAIM_LEASE_MINUTES,
  decideReminder,
  canStillWait,
  decideUnconfirmed,
  type PropertyFacts,
  type ReminderDecision,
  type ReminderFacts,
} from './domain/reminder-delivery.js';
import {
  MINUTE_MS,
  creationWindowStart,
  planLeadChange,
  planReminder,
  type ReminderRefusal,
} from './domain/reminder-schedule.js';
import { ReminderCancelReason } from './domain/reminder-state.js';

/** How a delivery ends its claim (#157, BR-008-32); `move`: the date it found moved (BR-007-18). */
export type ClaimOutcome =
  | { kind: 'SENT'; move?: { dateAt: Date; sendAt: Date } }
  | { kind: 'CANCELLED'; reason: ReminderCancelReason | null }
  /** `afterSend`: the attempt was a real send that failed (it counts toward the cap). */
  | { kind: 'FAILED'; afterSend: boolean }
  | {
      kind: 'RELEASE';
      afterSend: boolean;
      nextAttemptAt?: Date;
      move?: { dateAt: Date; sendAt: Date };
    };

export interface SyncCounts {
  moved: number;
  cancelled: number;
  failed: number;
}

/** What the delivery decisions read of a reminder: a record, or one populated with its auction. */
type ReminderTimes = Pick<ReminderRecord, 'roundLabel' | 'dateAt' | 'leadMinutes' | 'sendAt'>;

function factsOf(reminder: ReminderTimes): ReminderFacts {
  return {
    roundLabel: reminder.roundLabel,
    dateAt: reminder.dateAt,
    leadMinutes: reminder.leadMinutes,
    sendAt: reminder.sendAt,
  };
}

function propertyFactsOf(
  auction: {
    available?: boolean;
    rounds?: readonly { label: string; date: Date | null }[] | null;
  } | null,
): PropertyFacts {
  if (auction === null) return null;
  return {
    available: auction.available ?? true, // the stored record may predate the flag
    rounds: (auction.rounds ?? []).map((round) => ({ label: round.label, date: round.date })),
  };
}

// SPEC-002 BR-002-02: a reminder belongs to its account alone. Request paths take the request's
// AccessContext and reach reminders only through the account-scoped repository (AR-08, AR-12); the
// scheduler's paths (getDueReminders, markAsSent, logNotification) are the named cross-account
// ones, and deliver each reminder to its own account (BR-002-29).
//
// SPEC-007: a reminder is for a date of a property (a round) with a lead time (BR-007-13..16).
// `state` and `sendAt` are the model; the previous release's shape (`status`, `scheduledAt`,
// `channel`, and the `{ auctionId, scheduledAt }` requests) is gone since the AR-28 contract
// (migration 0019).
@Injectable()
export class RemindersService {
  constructor(
    private readonly reminders: RemindersRepository,
    private readonly notificationLog: NotificationLogService,
    private readonly auctionsService: AuctionsService,
    private readonly clock: Clock, // AR-24
    @Inject(businessConfig.KEY)
    private readonly config: ConfigType<typeof businessConfig>,
    private readonly preferences: NotificationPreferencesService,
  ) {}

  /**
   * BR-007-13..16: a reminder for a date of an active property. An identical SCHEDULED or SENDING
   * reminder is refused by the unique index (AR-15), so a race of two identical requests is one 201
   * and one 409.
   *
   * An account holds at most REMINDERS_MAX_PER_USER scheduled reminders (AR-43): the next create is
   * REMINDER_LIMIT_REACHED. AR-15: the limit is not a count read and then acted on. The reminder
   * is inserted, the account's scheduled reminders are counted again, and when they are over the
   * limit the one just inserted is deleted (by its id) and the request is refused; two requests
   * racing for the last place may both back off, which is the safe side.
   * A failure of the recount or of the back-off itself (a database error) can leave the account one
   * reminder over the limit until the next create sees it: accepted. A back-off that finds the
   * reminder gone, or no longer scheduled, still answers REMINDER_LIMIT_REACHED.
   *
   * An account creates at most REMINDERS_MAX_CREATED_PER_DAY new reminders in 24 hours (AR-43):
   * the next create is REMINDER_DAILY_LIMIT_REACHED. Its records created in that time count,
   * whatever their state now. It is counted before and again after the insert, like the limit above.
   *
   * SPEC-008 BR-008-06: none is created while the account has reminder e-mails off
   * (REMINDER_EMAILS_OFF), looked at again after the insert like the limit. A change that commits
   * in the instant after that second look leaves a scheduled reminder, which the send-time check
   * cancels.
   */
  async create(ctx: AccessContext, dto: CreateReminderDto): Promise<PopulatedReminder> {
    const found = await this.auctionsService.findForReminder(dto.auctionCode);
    if (!found) {
      throw new DomainError('AUCTION_NOT_FOUND');
    }
    const accepted = this.accepted(
      planReminder({
        property: { available: found.auction.available, rounds: found.auction.rounds },
        roundLabel: dto.roundLabel,
        leadMinutes: dto.leadMinutes,
        now: this.clock.now(),
      }),
    );

    await this.assertReminderEmailsOn(ctx);

    // AR-43: the limit is a setting (REMINDERS_MAX_PER_USER), not a constant here.
    const { maxPerUser } = this.config.reminders;
    const limitReached = () => new DomainError('REMINDER_LIMIT_REACHED', { limit: maxPerUser });
    // The plain case is answered before anything is written.
    if ((await this.reminders.countScheduled(ctx)) >= maxPerUser) throw limitReached();

    // the clock's now stamps the record, so the 24 hours are counted on one clock (AR-24)
    const createdAt = this.clock.now();
    const since = creationWindowStart(createdAt);
    const { maxCreatedPerDay } = this.config.reminders;
    const dailyLimitReached = () =>
      new DomainError('REMINDER_DAILY_LIMIT_REACHED', { limit: maxCreatedPerDay });
    if ((await this.reminders.countCreatedSince(ctx, since)) >= maxCreatedPerDay) {
      throw dailyLimitReached();
    }

    try {
      // BR-002-11: the account comes from the context, never from the request body.
      const record = {
        auction: found.id,
        auctionCode: found.auction.code,
        roundLabel: accepted.roundLabel,
        dateAt: accepted.dateAt,
        leadMinutes: accepted.leadMinutes,
        sendAt: accepted.sendAt,
        state: ReminderState.SCHEDULED,
        cancelReason: null,
        sentAt: null,
        attempts: 0,
        description: dto.description,
        // Mongoose keeps a `createdAt` it is given; the repository's type leaves timestamps out
        createdAt,
      };
      const saved = await this.reminders.create(ctx, record);
      // AR-15: count again after the insert; past the limit, take this reminder back.
      if ((await this.reminders.countScheduled(ctx)) > maxPerUser) {
        await this.takeBack(ctx, saved._id.toString());
        throw limitReached();
      }
      if ((await this.reminders.countCreatedSince(ctx, since)) > maxCreatedPerDay) {
        await this.takeBack(ctx, saved._id.toString());
        throw dailyLimitReached();
      }
      try {
        await this.assertReminderEmailsOn(ctx);
      } catch (error) {
        await this.takeBack(ctx, saved._id.toString());
        throw error;
      }
      return await this.findPopulatedById(ctx, saved._id.toString());
    } catch (error) {
      if (isDuplicateKey(error)) throw new DomainError('REMINDER_DUPLICATE'); // AR-37
      throw error;
    }
  }

  private async assertReminderEmailsOn(ctx: AccessContext): Promise<void> {
    if (!(await this.preferences.isEmailOn(ctx, 'PROPERTY_DATE_REMINDER'))) {
      throw new DomainError('REMINDER_EMAILS_OFF');
    }
  }

  /** Undoes an insert that must be refused. */
  private async takeBack(ctx: AccessContext, id: string): Promise<void> {
    try {
      await this.reminders.deleteById(ctx, id, STILL_SCHEDULED);
    } catch (error) {
      // Already deleted or cancelled meanwhile, or taken by the delivery job (no longer
      // scheduled): the request is refused all the same. Anything else is a real failure.
      if (!(error instanceof DomainError && error.code === 'REMINDER_NOT_FOUND')) throw error;
    }
  }

  private accepted<T extends { ok: true }>(plan: T | ReminderRefusal): T {
    if (!plan.ok) throw new DomainError(plan.code);
    return plan;
  }

  /** AR-35: one page of the account's reminders, soonest first (`_id` breaks sendAt ties). */
  async findPageByUser(
    ctx: AccessContext,
    page: PageRequest,
  ): Promise<Paginated<PopulatedReminder>> {
    const [total, items] = await Promise.all([
      this.reminders.count(ctx),
      this.reminders.findPopulatedPage(ctx, page),
    ]);
    return paginated(items, total, page);
  }

  /** REMINDER_NOT_FOUND alike for another account's, a missing and a malformed id (AR-14). */
  async findOne(ctx: AccessContext, reminderId: string): Promise<PopulatedReminder> {
    return this.findPopulatedById(ctx, reminderId);
  }

  /**
   * BR-007-20: while SCHEDULED, the lead time (and the description) change; the send time is
   * recomputed and must stay in the future. Anything else is read-only: REMINDER_ALREADY_SENT.
   */
  async update(
    ctx: AccessContext,
    reminderId: string,
    dto: UpdateReminderDto,
  ): Promise<PopulatedReminder> {
    let reminder = await this.scheduledReminder(ctx, reminderId);
    for (let attempt = 0; ; attempt++) {
      const { changes, derivedFromDate } = this.plannedChanges(reminder, dto);
      if (Object.keys(changes).length === 0) break;
      try {
        // One conditional write: still the account's and still scheduled (a reminder the scheduler
        // took in between is not changed). A send time computed from the date and round that were
        // read is written only while they are still those (AR-15): a concurrent change of the round
        // would otherwise leave sendAt != dateAt - leadMinutes.
        await this.reminders.updateById(
          ctx,
          reminderId,
          changes,
          derivedFromDate
            ? {
                ...STILL_SCHEDULED,
                dateAt: { $eq: reminder.dateAt ?? null },
                roundLabel: { $eq: reminder.roundLabel ?? null },
              }
            : STILL_SCHEDULED,
        );
        break;
      } catch (error) {
        if (isDuplicateKey(error)) throw new DomainError('REMINDER_DUPLICATE'); // AR-37
        // A miss on the pinned write: read again (a reminder that ended or went answers as it does
        // on the first read) and plan from what is there, once. A second miss answers as today.
        const missed = error instanceof DomainError && error.code === 'REMINDER_NOT_FOUND';
        if (!missed || !derivedFromDate || attempt > 0) throw error;
        reminder = await this.scheduledReminder(ctx, reminderId);
      }
    }
    return this.findPopulatedById(ctx, reminderId);
  }

  /** The changes a request makes to `reminder` as read; `derivedFromDate` when they follow from its date or round. */
  private plannedChanges(
    reminder: ReminderRecord,
    dto: UpdateReminderDto,
  ): {
    changes: Partial<Pick<ReminderRecord, 'leadMinutes' | 'sendAt' | 'description'>>;
    derivedFromDate: boolean;
  } {
    const changes: Partial<Pick<ReminderRecord, 'leadMinutes' | 'sendAt' | 'description'>> = {};
    let derivedFromDate = false;

    if (dto.leadMinutes !== undefined) {
      // A fixed-time reminder has no date to count back from: 422.
      if (!reminder.dateAt) throw new DomainError('REMINDER_ROUND_NOT_FOUND');
      const planned = this.accepted(
        planLeadChange({
          dateAt: reminder.dateAt,
          leadMinutes: dto.leadMinutes,
          now: this.clock.now(),
        }),
      );
      changes.leadMinutes = dto.leadMinutes;
      changes.sendAt = planned.sendAt;
      derivedFromDate = true;
    }

    if (dto.description !== undefined) {
      changes.description = dto.description;
    }
    return { changes, derivedFromDate };
  }

  // Re-reads a reminder of the account with its auction. Gone in between → 404 (DV-03).
  private async findPopulatedById(ctx: AccessContext, id: string): Promise<PopulatedReminder> {
    const reminder = await this.reminders.findPopulatedById(ctx, id);
    if (!reminder) {
      throw new DomainError('REMINDER_NOT_FOUND');
    }
    return reminder;
  }

  /** SPEC-008: how many reminders turning reminder e-mails off would cancel. */
  countAwaitingSend(ctx: AccessContext): Promise<number> {
    return this.reminders.countAwaitingSend(ctx);
  }

  /** BR-007-20: only a SCHEDULED reminder is deleted; a conditional write like the update's. */
  async delete(ctx: AccessContext, reminderId: string): Promise<void> {
    await this.scheduledReminder(ctx, reminderId);
    await this.reminders.deleteById(ctx, reminderId, STILL_SCHEDULED);
  }

  /** The account's reminder, still scheduled: REMINDER_NOT_FOUND, else REMINDER_ALREADY_SENT. */
  private async scheduledReminder(ctx: AccessContext, reminderId: string): Promise<ReminderRecord> {
    const reminder = await this.reminders.findById(ctx, reminderId);
    if (!reminder) {
      throw new DomainError('REMINDER_NOT_FOUND');
    }
    if (reminder.state !== ReminderState.SCHEDULED) {
      throw new DomainError('REMINDER_ALREADY_SENT');
    }
    return reminder;
  }

  /**
   * Scheduler (AR-12, BR-002-29): every account's reminders due now and not held by a live claim,
   * oldest first; `after`, the last one of the batch before, reads on from it.
   */
  async getDueReminders(limit: number = 100, after?: DueCursor): Promise<PopulatedReminder[]> {
    return this.reminders.findDueAcrossAccounts(this.clock.now(), limit, after);
  }

  /**
   * Scheduler (AR-12, #157): claims one due reminder before anything is sent (SENDING, a lease of
   * `CLAIM_LEASE_MINUTES`, one attempt more). Null when it is not due any more or another sender
   * holds it: of two overlapping runs, exactly one gets it. The reminder is returned as it is NOW,
   * with its auction, so the checks that follow read current data (TS-18).
   */
  claimDue(reminderId: string): Promise<PopulatedReminder | null> {
    const now = this.clock.now();
    return this.reminders.claimDueAcrossAccounts(reminderId, now, {
      token: randomUUID(),
      leaseUntil: new Date(now.getTime() + CLAIM_LEASE_MINUTES * MINUTE_MS),
    });
  }

  /** BR-007-18, BR-007-19: what becomes of a reminder, read against its property as it is now. */
  decide(reminder: ReminderTimes, auction: ReminderAuction | null): ReminderDecision {
    return decideReminder({
      reminder: factsOf(reminder),
      property: propertyFactsOf(auction),
      now: this.clock.now(),
    });
  }

  /** BR-001-04: the owner's address is unconfirmed: defer the reminder, or fail it past its date. */
  decideUnconfirmed(
    reminder: ReminderTimes,
    movedDateAt?: Date,
  ): ReturnType<typeof decideUnconfirmed> {
    return decideUnconfirmed({
      reminder: { ...factsOf(reminder), ...(movedDateAt ? { dateAt: movedDateAt } : {}) },
      now: this.clock.now(),
    });
  }

  /** BR-008-32: whether a reminder that could not be sent may still wait without using an attempt. */
  mayStillWait(reminder: ReminderTimes, movedDateAt?: Date): boolean {
    return canStillWait({
      reminder: { ...factsOf(reminder), ...(movedDateAt ? { dateAt: movedDateAt } : {}) },
      now: this.clock.now(),
    });
  }

  /**
   * Scheduler (AR-12, #157): ends the claim the reminder was read with, in ONE write conditional on
   * still holding it (a claim that expired and was taken over writes nothing). Answers whether it
   * was applied.
   */
  async settleClaim(
    reminder: Pick<ReminderRecord, '_id' | 'claimToken'>,
    outcome: ClaimOutcome,
  ): Promise<boolean> {
    const now = this.clock.now();
    const move =
      'move' in outcome && outcome.move
        ? { dateAt: outcome.move.dateAt, sendAt: outcome.move.sendAt }
        : {};
    let changes: ReminderSettlement;
    let attemptCounts = true;
    switch (outcome.kind) {
      case 'SENT':
        changes = { state: ReminderState.SENT, sentAt: now, ...move };
        break;
      case 'CANCELLED':
        changes = { state: ReminderState.CANCELLED, cancelReason: outcome.reason };
        attemptCounts = false; // nothing was sent
        break;
      case 'FAILED':
        changes = { state: ReminderState.FAILED };
        attemptCounts = outcome.afterSend;
        break;
      case 'RELEASE':
        changes = {
          state: ReminderState.SCHEDULED,
          ...move,
          ...(outcome.nextAttemptAt ? { nextAttemptAt: outcome.nextAttemptAt } : {}),
        };
        attemptCounts = outcome.afterSend;
        break;
    }
    // AR-15, BR-007-16: a SENDING row holds its place in the unique index, so no identical reminder
    // exists to collide with a release back to SCHEDULED; any write error is the caller's.
    return this.reminders.settleClaimAcrossAccounts(
      reminder._id.toString(),
      reminder.claimToken ?? '',
      changes,
      attemptCounts ? 0 : -1,
    );
  }

  /**
   * BR-007-18, BR-007-19 (the daily date sync): the SCHEDULED reminders of one property follow its
   * dates. A moved round re-times them with the same lead; a vanished round or property cancels them
   * with the reason; a date long past fails them. A reminder whose new send time is already past but
   * whose date is ahead is simply due: the next delivery run sends it. One conditional write per
   * reminder, on the date, lead time and send time that were read, so a delivery or an edit in between
   * wins, and a second run
   * finds nothing to do (idempotent). Counts only, never what the reminders say (SC-15).
   */
  async syncPropertyDates(code: string): Promise<SyncCounts> {
    const found = await this.auctionsService.findForReminder(code);
    const property = propertyFactsOf(found?.auction ?? null);
    const counts: SyncCounts = { moved: 0, cancelled: 0, failed: 0 };
    let after: string | null = null;
    for (;;) {
      const page = await this.reminders.findScheduledOfPropertyAcrossAccounts(code, after, 200);
      for (const reminder of page) {
        const decision = decideReminder({
          reminder: factsOf(reminder),
          property,
          now: this.clock.now(),
        });
        let changes: ReminderSettlement | null = null;
        let kind: keyof SyncCounts | null = null;
        if (decision.action === 'MOVE') {
          changes = { dateAt: decision.dateAt, sendAt: decision.sendAt };
          kind = 'moved';
        } else if (decision.action === 'CANCEL') {
          changes = { state: ReminderState.CANCELLED, cancelReason: decision.reason };
          kind = 'cancelled';
        } else if (decision.action === 'FAIL') {
          changes = { state: ReminderState.FAILED };
          kind = 'failed';
        }
        if (changes && kind) {
          const applied = await this.reminders.updateScheduledAcrossAccounts(reminder, changes);
          if (applied) counts[kind] += 1;
        }
      }
      const last = page[page.length - 1];
      if (page.length < 200 || !last) return counts;
      after = last._id.toString();
    }
  }

  /** BR-007-18: the properties of these codes that have a SCHEDULED reminder (the sync skips the rest). */
  codesWithScheduledRemindersAcrossAccounts(codes: readonly string[]): Promise<string[]> {
    return this.reminders.codesWithScheduledRemindersAcrossAccounts(codes);
  }

  /**
   * SPEC-010 BR-010-14 (closure effect, repeated by the purge): the closed account's pending
   * reminders are cancelled so the scheduler never selects them. Idempotent; answers how many.
   */
  cancelPendingOfAccount(userId: string): Promise<number> {
    return this.reminders.cancelPendingOfAccountByJob(userId);
  }

  /**
   * SPEC-009 BR-009-17: a reactivated account's reminders whose time passed while it was deactivated
   * are cancelled, never sent late; the ones still in the future stay. Idempotent; answers how many.
   */
  cancelDueOfAccount(userId: string): Promise<number> {
    return this.reminders.cancelDueOfAccountByJob(userId, this.clock.now());
  }

  /** Scheduler (AR-12, BR-002-29): the attempt is logged for the reminder's own account. */
  async logNotification(
    reminderId: string,
    userId: string,
    channel: NotificationChannel,
    recipient: string,
    success: boolean,
    errorMessage?: string,
    senderMessageId?: string,
  ): Promise<void> {
    await this.notificationLog.recordReminderDeliveryByJob(userId, {
      reminderId,
      eventType: 'PROPERTY_DATE_REMINDER', // SPEC-008 BR-008-33
      channel,
      recipient,
      success,
      errorMessage,
      senderMessageId,
    });
  }
}
