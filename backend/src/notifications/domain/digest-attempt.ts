// SPEC-008 BR-008-31, BR-008-32 (#8): what becomes of a digest attempt that did not send: retried the
// same Brasília day, given up, or left uncounted because the server was given nothing to refuse for
// itself (the send rate, the daily quota). Pure (AR-05).
import { brasiliaCalendarDate } from '../../common/clock/brasilia-time.js';

/** How long one claim of an account's digest lasts; far longer than one composition and send. */
export const DIGEST_CLAIM_LEASE_MINUTES = 10;
/** Attempts of one account's digest in a day, the first included. */
export const DIGEST_MAX_ATTEMPTS = 4;
/** The wait after the 1st, 2nd and 3rd failed attempt. */
export const DIGEST_RETRY_DELAYS_MINUTES = [5, 15, 60] as const;
/** The wait of an account that got no turn under the send rate. */
export const DIGEST_RATE_WAIT_MINUTES = 1;
/** The pause of the whole run when the sender's daily quota is used up. */
export const DIGEST_QUOTA_PAUSE_MINUTES = 60;

const minutesAfter = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000);

export function leaseUntil(now: Date): Date {
  return minutesAfter(now, DIGEST_CLAIM_LEASE_MINUTES);
}

export type DigestFailureKind = 'WAIT' | 'QUOTA' | 'PERMANENT' | 'TEMPORARY';

/**
 * Reads what was thrown by its name and code only (the mail port's `MailError`s, which carry nothing
 * the server said, SC-15); anything else may work later.
 */
export function digestFailureKind(error: unknown): DigestFailureKind {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  if (name === 'PermanentMailError') return 'PERMANENT';
  if (name !== 'TemporaryMailError') return 'TEMPORARY';
  if (code === 'MAIL_WAIT_EXCEEDED') return 'WAIT';
  return code === 'MAIL_DAILY_QUOTA' ? 'QUOTA' : 'TEMPORARY';
}

export type DigestFailureOutcome =
  { state: 'RETRY'; nextAttemptAt: Date; countsAttempt: boolean } | { state: 'FAILED' };

/**
 * BR-008-32. `attempts` counts the one that failed; `day` is the Brasília day of the claim, and a
 * retry that would fall after it is not made (the next day's digest holds the same events).
 */
export function afterDigestFailure(
  kind: DigestFailureKind,
  attempts: number,
  now: Date,
  day: string,
): DigestFailureOutcome {
  if (kind === 'WAIT' || kind === 'QUOTA') {
    const wait = kind === 'WAIT' ? DIGEST_RATE_WAIT_MINUTES : DIGEST_QUOTA_PAUSE_MINUTES;
    return { state: 'RETRY', nextAttemptAt: minutesAfter(now, wait), countsAttempt: false };
  }
  const delay = DIGEST_RETRY_DELAYS_MINUTES[attempts - 1];
  if (kind === 'PERMANENT' || attempts >= DIGEST_MAX_ATTEMPTS || delay === undefined) {
    return { state: 'FAILED' };
  }
  const nextAttemptAt = minutesAfter(now, delay);
  return brasiliaCalendarDate(nextAttemptAt) === day
    ? { state: 'RETRY', nextAttemptAt, countsAttempt: true }
    : { state: 'FAILED' };
}
