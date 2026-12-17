// BR-001-05, BR-001-06, BR-001-21, BR-001-22, SC-04: the account e-mails a person can ask for again
// (password recovery and e-mail confirmation) are limited per account: one every 2 minutes and 5 per
// hour, each kind with an allowance of its own. Pure (AR-05): the time comes as an argument;
// `UsersService` applies the same rule inside one conditional update.

export const ACCOUNT_EMAIL_WAIT_MS = 2 * 60 * 1000;
export const ACCOUNT_EMAIL_WINDOW_MS = 60 * 60 * 1000;
export const ACCOUNT_EMAILS_PER_WINDOW = 5;

/** The account field that holds the allowance of each kind of e-mail. */
export type AccountEmailLimitField = 'recoveryEmailSentAt' | 'confirmationEmailSentAt';

/**
 * One e-mail an account asked for. `waitReleased`: it could not be sent, so it no longer holds back
 * the next one; it still counts for the hour.
 */
export interface AccountEmailEntry {
  readonly at: Date;
  readonly waitReleased: boolean;
}

/**
 * The limits at `now`: an entry after `windowAfter` counts for the hour, and one after `waitAfter`
 * (not released) makes the next request wait. Exactly 2 minutes or 1 hour later it no longer does.
 */
export function accountEmailCutoffs(now: Date): { waitAfter: Date; windowAfter: Date } {
  return {
    waitAfter: new Date(now.getTime() - ACCOUNT_EMAIL_WAIT_MS),
    windowAfter: new Date(now.getTime() - ACCOUNT_EMAIL_WINDOW_MS),
  };
}

/** The entries to store when an e-mail may be sent at `now`, or null when it may not. */
export function claimAccountEmail(
  entries: readonly AccountEmailEntry[],
  now: Date,
): AccountEmailEntry[] | null {
  const { waitAfter, windowAfter } = accountEmailCutoffs(now);
  const recent = entries.filter((entry) => entry.at > windowAfter);
  const waiting = recent.some((entry) => !entry.waitReleased && entry.at > waitAfter);
  if (waiting || recent.length >= ACCOUNT_EMAILS_PER_WINDOW) return null;
  return [...recent, { at: now, waitReleased: false }];
}

/**
 * The whole seconds, rounded up, until `claimAccountEmail` accepts again: the longer of the 2-minute
 * wait and the hourly one. 0 when it accepts at `now`.
 */
export function accountEmailRetryAfterSeconds(
  entries: readonly AccountEmailEntry[],
  now: Date,
): number {
  const waitEnds = entries
    .filter((entry) => !entry.waitReleased)
    .map((entry) => entry.at.getTime() + ACCOUNT_EMAIL_WAIT_MS);
  // The hour has room again once its 5th newest entry leaves it; with fewer there is none to wait for.
  const hourEnds = entries
    .map((entry) => entry.at.getTime() + ACCOUNT_EMAIL_WINDOW_MS)
    .sort((a, b) => b - a)
    .slice(ACCOUNT_EMAILS_PER_WINDOW - 1, ACCOUNT_EMAILS_PER_WINDOW);
  const until = Math.max(now.getTime(), ...waitEnds, ...hourEnds);
  return Math.ceil((until - now.getTime()) / 1000);
}

/**
 * Releases the wait of the claim made at `claimedAt`, and no other: no two entries that still wait
 * are within 2 minutes of each other, so the instant names at most one of them.
 */
export function releaseAccountEmailWait(
  entries: readonly AccountEmailEntry[],
  claimedAt: Date,
): AccountEmailEntry[] {
  return entries.map((entry) =>
    !entry.waitReleased && entry.at.getTime() === claimedAt.getTime()
      ? { at: entry.at, waitReleased: true }
      : entry,
  );
}
