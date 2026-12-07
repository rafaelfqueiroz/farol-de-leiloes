import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { parseISO } from 'date-fns';
import { ReminderChannel, ReminderState } from './schemas/reminder.schema.js';
import type { AccessContext } from '../access/access-context.js';
import {
  RemindersRepository,
  STILL_SCHEDULED,
  type ReminderRecord,
  type ReminderSettlement,
} from './reminders.repository.js';
import { NotificationLogsRepository } from './notification-logs.repository.js';
import { AuctionsService } from '../auctions/auctions.service.js';
import { CreateReminderDto } from './dto/create-reminder.dto.js';
import { UpdateReminderDto } from './dto/update-reminder.dto.js';
import { PopulatedReminder, type ReminderAuction } from './interfaces/reminder.interface.js';
import { DomainError } from '../common/errors/domain-error.js';
import businessConfig from '../config/business.config.js';
import { Clock } from '../common/clock/clock.js';
import { inBrasilia } from '../common/clock/brasilia-time.js';
import { isDuplicateKey } from '../common/mongo/duplicate-key.js';
import { type PageRequest, type Paginated, paginated } from '../common/pagination/paginated.js';
import {
  CLAIM_LEASE_MINUTES,
  decideReminder,
  decideUnconfirmed,
  type PropertyFacts,
  type ReminderDecision,
  type ReminderFacts,
} from './domain/reminder-delivery.js';
import {
  MINUTE_MS,
  planFixedTime,
  planLeadChange,
  planLegacyReminder,
  planReminder,
  type ReminderPlan,
  type ReminderRefusal,
} from './domain/reminder-schedule.js';
import { legacyStatusOf, ReminderCancelReason, stateOfStored } from './domain/reminder-state.js';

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

/** AR-28: a state with the legacy status the previous release reads, always written together. */
function ended(state: ReminderState): {
  state: ReminderState;
  status: ReturnType<typeof legacyStatusOf>;
} {
  return { state, status: legacyStatusOf(state) };
}

/** What the delivery decisions read of a reminder: a record, or one populated with its auction. */
type ReminderTimes = Pick<
  ReminderRecord,
  'roundLabel' | 'dateAt' | 'leadMinutes' | 'sendAt' | 'scheduledAt'
>;

function factsOf(reminder: ReminderTimes): ReminderFacts {
  return {
    roundLabel: reminder.roundLabel,
    dateAt: reminder.dateAt,
    leadMinutes: reminder.leadMinutes,
    // AR-28: the legacy time wins (the previous release moves only `scheduledAt`, and a row it wrote has no sendAt).
    sendAt: reminder.scheduledAt,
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
// AR-28: `state` is the model; `status`, `scheduledAt` and `channel` are written in sync with it
// for the previous release, and a request in the previous shape (auctionId, scheduledAt, channel)
// is still accepted and mapped to the new one.
@Injectable()
export class RemindersService {
  constructor(
    private readonly reminders: RemindersRepository,
    private readonly notificationLogs: NotificationLogsRepository,
    private readonly auctionsService: AuctionsService,
    private readonly clock: Clock, // AR-24
    @Inject(businessConfig.KEY)
    private readonly config: ConfigType<typeof businessConfig>,
  ) {}

  /**
   * BR-007-13..16: a reminder for a date of an active property. The legacy shape (`auctionId`) is
   * mapped to the earliest round at or after `scheduledAt`. An identical SCHEDULED reminder is
   * refused by the unique index (AR-15), so a race of two identical requests is one 201 and one 409.
   *
   * An account holds at most REMINDERS_MAX_PER_USER scheduled reminders (AR-43): the next create is
   * REMINDER_LIMIT_REACHED. AR-15: the limit is not a count read and then acted on. The reminder
   * is inserted, the account's scheduled reminders are counted again, and when they are over the
   * limit the one just inserted is deleted (by its id) and the request is refused; two requests
   * racing for the last place may both back off, which is the safe side.
   * A failure of the recount or of the back-off itself (a database error) can leave the account one
   * reminder over the limit until the next create sees it: accepted. A back-off that finds the
   * reminder gone, or no longer scheduled, still answers REMINDER_LIMIT_REACHED.
   */
  async create(ctx: AccessContext, dto: CreateReminderDto): Promise<PopulatedReminder> {
    const legacy = dto.auctionId !== undefined;
    const found = await this.auctionsService.findForReminder(
      (legacy ? dto.auctionId : dto.auctionCode) ?? '',
    );
    if (!found) {
      throw new DomainError('AUCTION_NOT_FOUND');
    }
    const now = this.clock.now();
    const property = { available: found.auction.available, rounds: found.auction.rounds };
    const plan = legacy
      ? planLegacyReminder({ property, scheduledAt: this.parseScheduledAt(dto.scheduledAt), now })
      : planReminder({
          property,
          roundLabel: dto.roundLabel ?? '',
          leadMinutes: dto.leadMinutes ?? Number.NaN,
          now,
        });
    const accepted = this.accepted(plan);

    // AR-43: the limit is a setting (REMINDERS_MAX_PER_USER), not a constant here.
    const { maxPerUser } = this.config.reminders;
    const limitReached = () => new DomainError('REMINDER_LIMIT_REACHED', { limit: maxPerUser });
    // The plain case is answered before anything is written.
    if ((await this.reminders.countScheduled(ctx)) >= maxPerUser) throw limitReached();

    try {
      // BR-002-11: the account comes from the context, never from the request body.
      const saved = await this.reminders.create(ctx, {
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
        // LEGACY (AR-28), in sync with the above for the previous release.
        channel: ReminderChannel.EMAIL,
        scheduledAt: accepted.sendAt,
        status: legacyStatusOf(ReminderState.SCHEDULED),
      });
      // AR-15: count again after the insert; past the limit, take this reminder back.
      if ((await this.reminders.countScheduled(ctx)) > maxPerUser) {
        try {
          await this.reminders.deleteById(ctx, saved._id.toString(), STILL_SCHEDULED);
        } catch (error) {
          // Already deleted meanwhile, or taken by the delivery job (no longer scheduled): the
          // request is refused all the same. Anything else is a real failure.
          if (!(error instanceof DomainError && error.code === 'REMINDER_NOT_FOUND')) throw error;
        }
        throw limitReached();
      }
      return await this.findPopulatedById(ctx, saved._id.toString());
    } catch (error) {
      if (isDuplicateKey(error)) throw new DomainError('REMINDER_DUPLICATE'); // AR-37
      throw error;
    }
  }

  private accepted<T extends { ok: true }>(plan: T | ReminderRefusal): T {
    if (!plan.ok) throw new DomainError(plan.code);
    return plan;
  }

  // An ISO string from the DTO: an offset, when given, says which instant it is; without one it is
  // Brasília wall-clock time (AR-23), never the server's own zone. Not rounded (BR-007-14).
  private parseScheduledAt(scheduledAt: string | undefined): Date {
    return new Date(parseISO(scheduledAt ?? '', { in: inBrasilia }).getTime());
  }

  /** AR-35: one page of the account's reminders, soonest first (`_id` breaks scheduledAt ties). */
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
   * recomputed and must stay in the future. The legacy shape's `scheduledAt` is mapped as on create
   * (`channel` is ignored). Anything else is read-only: REMINDER_ALREADY_SENT.
   */
  async update(
    ctx: AccessContext,
    reminderId: string,
    dto: UpdateReminderDto,
  ): Promise<PopulatedReminder> {
    let reminder = await this.scheduledReminder(ctx, reminderId);
    for (let attempt = 0; ; attempt++) {
      const { changes, derivedFromDate } = await this.plannedChanges(reminder, dto);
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
  private async plannedChanges(
    reminder: ReminderRecord,
    dto: UpdateReminderDto,
  ): Promise<{
    changes: Partial<
      Pick<
        ReminderRecord,
        'roundLabel' | 'dateAt' | 'leadMinutes' | 'sendAt' | 'scheduledAt' | 'description'
      >
    >;
    derivedFromDate: boolean;
  }> {
    const changes: Partial<
      Pick<
        ReminderRecord,
        'roundLabel' | 'dateAt' | 'leadMinutes' | 'sendAt' | 'scheduledAt' | 'description'
      >
    > = {};
    let derivedFromDate = false;

    if (dto.leadMinutes !== undefined) {
      // Covers a fixed-time reminder, and a row the previous release wrote after 0017 (no dateAt
      // until the contract reconcile): neither can take a lead time, so it answers 422 (AR-28).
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
      changes.scheduledAt = planned.sendAt;
      derivedFromDate = true;
    } else if (dto.scheduledAt !== undefined) {
      Object.assign(
        changes,
        await this.legacyTimeChange(reminder, this.parseScheduledAt(dto.scheduledAt)),
      );
      derivedFromDate = true;
    }

    if (dto.description !== undefined) {
      changes.description = dto.description;
    }
    return { changes, derivedFromDate };
  }

  // LEGACY (AR-28): the time the deployed UI asks for. A reminder tied to a round is mapped as on
  // create (the round may change); a fixed-time one just takes the time.
  private async legacyTimeChange(
    reminder: ReminderRecord,
    scheduledAt: Date,
  ): Promise<
    Pick<ReminderRecord, 'roundLabel' | 'dateAt' | 'leadMinutes' | 'sendAt' | 'scheduledAt'>
  > {
    const now = this.clock.now();
    const found = await this.auctionsService.findForReminder(
      reminder.auctionCode ?? reminder.auction.toString(),
    );
    if (!found) throw new DomainError('AUCTION_NOT_FOUND');
    if (reminder.roundLabel === null || reminder.roundLabel === undefined) {
      // BR-007-13, BR-007-15: a fixed-time one is bound like any other: an active property and a
      // time within the longest lead time.
      const planned = this.accepted(
        planFixedTime({
          property: { available: found.auction.available, rounds: found.auction.rounds },
          scheduledAt,
          now,
        }),
      );
      return {
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt: planned.sendAt,
        scheduledAt: planned.sendAt,
      };
    }
    const planned = this.accepted<ReminderPlan>(
      planLegacyReminder({
        property: { available: found.auction.available, rounds: found.auction.rounds },
        scheduledAt,
        now,
      }),
    );
    return {
      roundLabel: planned.roundLabel,
      dateAt: planned.dateAt,
      leadMinutes: planned.leadMinutes,
      sendAt: planned.sendAt,
      scheduledAt: planned.sendAt,
    };
  }

  // Re-reads a reminder of the account with its auction. Gone in between → 404 (DV-03).
  private async findPopulatedById(ctx: AccessContext, id: string): Promise<PopulatedReminder> {
    const reminder = await this.reminders.findPopulatedById(ctx, id);
    if (!reminder) {
      throw new DomainError('REMINDER_NOT_FOUND');
    }
    return reminder;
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
    if (stateOfStored(reminder) !== ReminderState.SCHEDULED) {
      throw new DomainError('REMINDER_ALREADY_SENT');
    }
    return reminder;
  }

  /** Scheduler (AR-12, BR-002-29): every account's reminders due now and not held by a live claim. */
  async getDueReminders(limit: number = 100): Promise<PopulatedReminder[]> {
    return this.reminders.findDueAcrossAccounts(this.clock.now(), limit);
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

  /**
   * Scheduler (AR-12, #157): ends the claim the reminder was read with, in ONE write conditional on
   * still holding it (a claim that expired and was taken over writes nothing). Answers whether it
   * was applied. The state is always written with its legacy status (AR-28).
   */
  async settleClaim(
    reminder: Pick<ReminderRecord, '_id' | 'claimToken'>,
    outcome: ClaimOutcome,
  ): Promise<boolean> {
    const now = this.clock.now();
    const move =
      'move' in outcome && outcome.move
        ? {
            dateAt: outcome.move.dateAt,
            sendAt: outcome.move.sendAt,
            scheduledAt: outcome.move.sendAt, // LEGACY (AR-28): equal to sendAt
          }
        : {};
    let changes: ReminderSettlement;
    let attemptCounts = true;
    switch (outcome.kind) {
      case 'SENT':
        changes = { ...ended(ReminderState.SENT), sentAt: now, ...move };
        break;
      case 'CANCELLED':
        changes = { ...ended(ReminderState.CANCELLED), cancelReason: outcome.reason };
        attemptCounts = false; // nothing was sent
        break;
      case 'FAILED':
        changes = ended(ReminderState.FAILED);
        attemptCounts = outcome.afterSend;
        break;
      case 'RELEASE':
        changes = {
          ...ended(ReminderState.SCHEDULED),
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
          changes = {
            dateAt: decision.dateAt,
            sendAt: decision.sendAt,
            scheduledAt: decision.sendAt,
          };
          kind = 'moved';
        } else if (decision.action === 'CANCEL') {
          changes = { ...ended(ReminderState.CANCELLED), cancelReason: decision.reason };
          kind = 'cancelled';
        } else if (decision.action === 'FAIL') {
          changes = ended(ReminderState.FAILED);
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
    channel: ReminderChannel,
    recipient: string,
    success: boolean,
    errorMessage?: string,
  ): Promise<void> {
    await this.notificationLogs.recordDeliveryByJob(userId, {
      reminderId,
      channel,
      recipient,
      success,
      errorMessage,
    });
  }
}
