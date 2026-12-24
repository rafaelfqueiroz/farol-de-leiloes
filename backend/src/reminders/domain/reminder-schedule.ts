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
 * SPEC-007: where the 24 hours of the limit on new reminders start. What was created at this instant
 * or before is outside it.
 */
export function creationWindowStart(now: Date): Date {
  return new Date(now.getTime() - 24 * 60 * MINUTE_MS);
}
