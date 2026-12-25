// SPEC-007 BR-007-18, BR-007-19, BR-007-21, SPEC-008 BR-008-09, BR-008-32: what becomes of a
// scheduled reminder when the property's dates move, when it comes due, and when its owner has not
// confirmed the address. One decision table for the delivery job and the daily date sync, so the two
// can never disagree. Pure (AR-05): "now" is an argument (AR-24).
import { isActive } from '../../auctions/domain/active.js';
import type { Round } from '../../auctions/domain/rounds.js';
import { MINUTE_MS, sendAtOf, type ReminderProperty } from './reminder-schedule.js';
import { ReminderCancelReason } from './reminder-state.js';

/** One delivery attempt's lease: a sender that dies leaves its claim to expire after this. */
export const CLAIM_LEASE_MINUTES = 10;

/** BR-001-04: how long an unconfirmed owner's reminder waits before it is looked at again. */
export const UNCONFIRMED_RETRY_MINUTES = 60;

/**
 * How long after its date a reminder is still worth sending. A lead of zero means "at the date
 * itself", and the job runs every minute, so it is always found a little after its date; an hour
 * leaves room for the attempts of BR-008-32. Past that the date is history and the reminder fails.
 */
export const DATE_GRACE_MINUTES = 60;

/** A fixed-time reminder (no round) of an unconfirmed owner fails once this long after its time. */
export const FIXED_TIME_DEADLINE_MINUTES = 24 * 60;

/** BR-008-30: how many due reminders one read of the drain takes. */
export const DRAIN_BATCH_SIZE = 50;

/**
 * BR-008-30: one run starts no new send after this long, so it ends about when the next one (a
 * minute later) starts. What is left is read by that run; overlapping runs are safe (#157).
 */
export const DRAIN_BUDGET_SECONDS = 50;

/**
 * BR-008-30, BR-008-32: minutes before the next attempt after a failed send: after the first, then
 * after each later one. With the default cap of 3 the last attempt comes about 10 minutes after the
 * first, inside the 15 minutes of BR-008-30, and a sender that is down for a few minutes does not
 * fail the reminder.
 */
export const RETRY_DELAY_MINUTES = { first: 2, later: 8 } as const;

/** When a reminder whose attempt number `attempts` failed may be tried again. */
export function nextAttemptAfter(attempts: number, now: Date): Date {
  const minutes = attempts > 1 ? RETRY_DELAY_MINUTES.later : RETRY_DELAY_MINUTES.first;
  return new Date(now.getTime() + minutes * MINUTE_MS);
}

/** What the decision reads of a stored reminder. */
export interface ReminderFacts {
  /** Null (or absent): a fixed-time reminder, tied to no round (migrations 0017 and 0019). */
  roundLabel?: string | null;
  dateAt?: Date | null;
  leadMinutes?: number | null;
  /** The send time as stored. */
  sendAt: Date;
}

/** The property as it is now; null when it no longer exists. */
export type PropertyFacts =
  (ReminderProperty & { rounds: readonly Pick<Round, 'label' | 'date'>[] }) | null;

export type ReminderDecision =
  /** The reminder stands as stored; `due`: its send time has come. */
  | { action: 'KEEP'; due: boolean }
  /** The date moved (BR-007-18): the new date and send time (same lead); `due`: send time has come. */
  | { action: 'MOVE'; dateAt: Date; sendAt: Date; due: boolean }
  /** BR-007-19: the property left or the round lost its date. */
  | { action: 'CANCEL'; reason: ReminderCancelReason }
  /** The date has passed beyond the grace: the reminder can no longer be of use. */
  | { action: 'FAIL'; code: 'DATE_PASSED' };

const isFixedTime = (reminder: ReminderFacts): boolean =>
  reminder.roundLabel == null || reminder.leadMinutes == null || reminder.dateAt == null;

/**
 * BR-007-18, BR-007-19, BR-007-21: the reminder against the property as it is at `now`.
 * - property gone or unavailable: CANCEL, PROPERTY_UNAVAILABLE;
 * - fixed-time reminder: kept while the property is active (else PROPERTY_UNAVAILABLE);
 * - round gone or without a date: CANCEL, DATE_REMOVED;
 * - the date plus the grace has passed: FAIL;
 * - the round's date differs from the stored one: MOVE to it, the send time recomputed with the same
 *   lead (a send time already past with the date still ahead is `due`, not lost);
 * - otherwise KEEP. `due` is `sendAt <= now`.
 */
export function decideReminder(input: {
  reminder: ReminderFacts;
  property: PropertyFacts;
  now: Date;
}): ReminderDecision {
  const { reminder, property, now } = input;
  const unavailable: ReminderDecision = {
    action: 'CANCEL',
    reason: ReminderCancelReason.PROPERTY_UNAVAILABLE,
  };
  if (property === null || !property.available) return unavailable;

  if (isFixedTime(reminder)) {
    if (!isActive(property, now)) return unavailable;
    return { action: 'KEEP', due: reminder.sendAt.getTime() <= now.getTime() };
  }

  const round = property.rounds.find((candidate) => candidate.label === reminder.roundLabel);
  const current = round?.date ?? null;
  if (current === null) {
    return { action: 'CANCEL', reason: ReminderCancelReason.DATE_REMOVED };
  }
  if (current.getTime() + DATE_GRACE_MINUTES * MINUTE_MS <= now.getTime()) {
    return { action: 'FAIL', code: 'DATE_PASSED' };
  }
  if (reminder.dateAt?.getTime() === current.getTime()) {
    // The date is the stored one: the stored send time stands.
    return { action: 'KEEP', due: reminder.sendAt.getTime() <= now.getTime() };
  }
  const sendAt = sendAtOf(current, reminder.leadMinutes as number);
  return { action: 'MOVE', dateAt: current, sendAt, due: sendAt.getTime() <= now.getTime() };
}

/**
 * BR-008-32: whether a reminder that could not be sent, through nothing wrong with the send itself
 * (an unconfirmed address, the send rate), may still wait without using an attempt: until its date
 * has passed, or, for a fixed-time one, 24 hours after its time.
 */
export function canStillWait(input: { reminder: ReminderFacts; now: Date }): boolean {
  const { reminder, now } = input;
  const deadline = isFixedTime(reminder)
    ? reminder.sendAt.getTime() + FIXED_TIME_DEADLINE_MINUTES * MINUTE_MS
    : (reminder.dateAt as Date).getTime();
  return now.getTime() < deadline;
}

/**
 * BR-001-04, BR-008-09: the owner's address is not confirmed, so nothing is sent. The reminder is
 * deferred (looked at again later, so it never crowds the due batch) while it may still wait
 * (`canStillWait`); then it fails.
 */
export function decideUnconfirmed(input: {
  reminder: ReminderFacts;
  now: Date;
}): { action: 'DEFER'; nextAttemptAt: Date } | { action: 'FAIL'; code: 'EMAIL_NOT_CONFIRMED' } {
  const { now } = input;
  if (!canStillWait(input)) return { action: 'FAIL', code: 'EMAIL_NOT_CONFIRMED' };
  return {
    action: 'DEFER',
    nextAttemptAt: new Date(now.getTime() + UNCONFIRMED_RETRY_MINUTES * MINUTE_MS),
  };
}

/**
 * BR-008-32: after a failed send, `attempts` (this one included) against the cap: retried (at
 * `nextAttemptAfter`), or failed for good.
 */
export function afterFailedSend(attempts: number, maxAttempts: number): 'RETRY' | 'FAIL' {
  return attempts >= maxAttempts ? 'FAIL' : 'RETRY';
}
