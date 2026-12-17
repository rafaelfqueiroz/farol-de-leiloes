// BR-001-21, BR-001-22: recovery e-mails are limited per account: one every 2 minutes and 5 per
// hour. Pure (AR-05): the time comes as an argument; `UsersService` applies the same rule inside one
// conditional update.

export const RECOVERY_EMAIL_WAIT_MS = 2 * 60 * 1000;
export const RECOVERY_EMAIL_WINDOW_MS = 60 * 60 * 1000;
export const RECOVERY_EMAILS_PER_WINDOW = 5;

/**
 * One recovery e-mail an account asked for. `waitReleased`: it could not be sent, so it no longer
 * holds back the next one; it still counts for the hour.
 */
export interface RecoveryEmailEntry {
  readonly at: Date;
  readonly waitReleased: boolean;
}

/**
 * The limits at `now`: an entry after `windowAfter` counts for the hour, and one after `waitAfter`
 * (not released) makes the next request wait. Exactly 2 minutes or 1 hour later it no longer does.
 */
export function recoveryEmailCutoffs(now: Date): { waitAfter: Date; windowAfter: Date } {
  return {
    waitAfter: new Date(now.getTime() - RECOVERY_EMAIL_WAIT_MS),
    windowAfter: new Date(now.getTime() - RECOVERY_EMAIL_WINDOW_MS),
  };
}

/** The entries to store when an e-mail may be sent at `now`, or null when it may not. */
export function claimRecoveryEmail(
  entries: readonly RecoveryEmailEntry[],
  now: Date,
): RecoveryEmailEntry[] | null {
  const { waitAfter, windowAfter } = recoveryEmailCutoffs(now);
  const recent = entries.filter((entry) => entry.at > windowAfter);
  const waiting = recent.some((entry) => !entry.waitReleased && entry.at > waitAfter);
  if (waiting || recent.length >= RECOVERY_EMAILS_PER_WINDOW) return null;
  return [...recent, { at: now, waitReleased: false }];
}

/**
 * Releases the wait of the claim made at `claimedAt`, and no other: no two entries that still wait
 * are within 2 minutes of each other, so the instant names at most one of them.
 */
export function releaseRecoveryEmailWait(
  entries: readonly RecoveryEmailEntry[],
  claimedAt: Date,
): RecoveryEmailEntry[] {
  return entries.map((entry) =>
    !entry.waitReleased && entry.at.getTime() === claimedAt.getTime()
      ? { at: entry.at, waitReleased: true }
      : entry,
  );
}
