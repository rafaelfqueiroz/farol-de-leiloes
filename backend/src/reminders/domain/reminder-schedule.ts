// SPEC-007 BR-007-13, BR-007-14, BR-007-15: when a reminder is sent. The send time is the date of
// a sale round minus the lead time. Brazil has no daylight saving time (Brasília is UTC-3 all
// year), so a day is 1440 minutes and the whole computation is on instants (AR-23). Pure (AR-05):
// "now" is an argument (AR-24).
import type { ErrorCode } from '../../common/errors/codes.js';
import { isActive } from '../../auctions/domain/active.js';
import type { Round } from '../../auctions/domain/rounds.js';

export const MINUTE_MS = 60_000;
export const DAY_MINUTES = 1440;
/** BR-007-15: the longest lead time, 366 days (a leap year), in minutes. */
export const MAX_LEAD_MINUTES = 366 * DAY_MINUTES;

/** What a reminder reads of a property: whether it is available and its rounds (BR-004-13). */
export interface ReminderProperty {
  available: boolean;
  rounds: readonly Pick<Round, 'label' | 'date'>[];
}

/** What a reminder is made of: the property date it is for, the lead time and the send time. */
export interface ReminderPlan {
  ok: true;
  roundLabel: string;
  dateAt: Date;
  leadMinutes: number;
  sendAt: Date;
}

/** A refusal, as the error code the API answers. */
export interface ReminderRefusal {
  ok: false;
  code: ErrorCode;
}

/** BR-007-15: a whole number of minutes, from zero (at the date itself) to a year and a day. */
export function isValidLeadMinutes(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_LEAD_MINUTES;
}

/** BR-007-14: the date minus the lead time. `sendAtOf(2027-03-09T13:00Z, 1440)` = 2027-03-08T13:00Z. */
export function sendAtOf(dateAt: Date, leadMinutes: number): Date {
  return new Date(dateAt.getTime() - leadMinutes * MINUTE_MS);
}

/** Why a property takes no reminder at all, or null when it does (BR-007-13: active only). */
function inactivity(property: ReminderProperty, now: Date): ReminderRefusal | null {
  if (isActive(property, now)) return null;
  // Not available: left the list. Available but not active: every round date has passed.
  return { ok: false, code: property.available ? 'AUCTION_ALREADY_STARTED' : 'AUCTION_NOT_ACTIVE' };
}

/**
 * BR-007-13, BR-007-14: a reminder for the round `roundLabel` of a property, `leadMinutes` before
 * the round's date. Refused when the property is not active, the round does not exist or has no
 * date (open-ended: nothing to count back from) (REMINDER_ROUND_NOT_FOUND), its date has passed
 * or the send time is not in the future (REMINDER_DATE_IN_PAST).
 */
export function planReminder(input: {
  property: ReminderProperty;
  roundLabel: string;
  leadMinutes: number;
  now: Date;
}): ReminderPlan | ReminderRefusal {
  const { property, roundLabel, leadMinutes, now } = input;
  const refused = inactivity(property, now);
  if (refused) return refused;
  if (!isValidLeadMinutes(leadMinutes)) return { ok: false, code: 'VALIDATION_FAILED' };
  const round = property.rounds.find((candidate) => candidate.label === roundLabel);
  const dateAt = round?.date ?? null;
  if (dateAt === null) return { ok: false, code: 'REMINDER_ROUND_NOT_FOUND' };
  if (dateAt.getTime() <= now.getTime()) return { ok: false, code: 'REMINDER_DATE_IN_PAST' };
  const sendAt = sendAtOf(dateAt, leadMinutes);
  if (sendAt.getTime() <= now.getTime()) return { ok: false, code: 'REMINDER_DATE_IN_PAST' };
  return { ok: true, roundLabel, dateAt, leadMinutes, sendAt };
}

/**
 * LEGACY shape (AR-28): the deployed UI asks for a time, not a round and a lead. The time is
 * mapped to the earliest round whose date is at or after it, with the lead time that lands on it
 * (whole minutes, rounded down: the send time is at most a minute after the time asked). Refused as
 * the old rules did: no round dates (AUCTION_START_DATE_MISSING), a time not in the future
 * (REMINDER_DATE_IN_PAST), a time after every round (REMINDER_AFTER_AUCTION_START).
 */
export function planLegacyReminder(input: {
  property: ReminderProperty;
  scheduledAt: Date;
  now: Date;
}): ReminderPlan | ReminderRefusal {
  const { property, scheduledAt, now } = input;
  const refused = inactivity(property, now);
  if (refused) return refused;
  const dated = property.rounds.flatMap((round) =>
    round.date === null ? [] : [{ label: round.label, date: round.date }],
  );
  if (dated.length === 0) return { ok: false, code: 'AUCTION_START_DATE_MISSING' };
  if (scheduledAt.getTime() <= now.getTime()) return { ok: false, code: 'REMINDER_DATE_IN_PAST' };
  let earliest: { label: string; date: Date } | null = null;
  for (const round of dated) {
    if (round.date.getTime() < scheduledAt.getTime()) continue;
    if (earliest === null || round.date.getTime() < earliest.date.getTime()) earliest = round;
  }
  if (earliest === null) return { ok: false, code: 'REMINDER_AFTER_AUCTION_START' };
  const leadMinutes = Math.floor((earliest.date.getTime() - scheduledAt.getTime()) / MINUTE_MS);
  if (!isValidLeadMinutes(leadMinutes)) return { ok: false, code: 'VALIDATION_FAILED' };
  return {
    ok: true,
    roundLabel: earliest.label,
    dateAt: earliest.date,
    leadMinutes,
    sendAt: sendAtOf(earliest.date, leadMinutes),
  };
}

/** BR-007-20: the lead time of a scheduled reminder changes; its send time must stay ahead. */
export function planLeadChange(input: {
  dateAt: Date;
  leadMinutes: number;
  now: Date;
}): { ok: true; sendAt: Date } | ReminderRefusal {
  const { dateAt, leadMinutes, now } = input;
  if (!isValidLeadMinutes(leadMinutes)) return { ok: false, code: 'VALIDATION_FAILED' };
  const sendAt = sendAtOf(dateAt, leadMinutes);
  if (sendAt.getTime() <= now.getTime()) return { ok: false, code: 'REMINDER_DATE_IN_PAST' };
  return { ok: true, sendAt };
}

/**
 * A legacy reminder tied to no round (rounds not collected): the time itself, in the future and no
 * further than the longest lead time (BR-007-15), for a property that is still active (BR-007-13).
 */
export function planFixedTime(input: {
  property: ReminderProperty;
  scheduledAt: Date;
  now: Date;
}): { ok: true; sendAt: Date } | ReminderRefusal {
  const refusal = inactivity(input.property, input.now);
  if (refusal) return refusal;
  if (input.scheduledAt.getTime() <= input.now.getTime()) {
    return { ok: false, code: 'REMINDER_DATE_IN_PAST' };
  }
  if (input.scheduledAt.getTime() - input.now.getTime() > MAX_LEAD_MINUTES * MINUTE_MS) {
    return { ok: false, code: 'VALIDATION_FAILED' };
  }
  return { ok: true, sendAt: input.scheduledAt };
}
