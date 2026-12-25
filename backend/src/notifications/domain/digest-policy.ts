// SPEC-008 BR-008-22..BR-008-25, DL-008-17 (#8): which run of the daily digest is due, when an
// account that keeps failing is moved to the present, and what a first run did not record. Pure
// (AR-05): the instants are arguments.
//
// The owner's decisions (2026-12-25): the first run is silent (it records what already matches and
// the cut-off and sends nothing; e-mails start with the next completed daily update), and after the
// switch was off, however briefly, the digest starts fresh with such a run. With the switch on,
// nothing is dropped for being old: a missed or failed day's events are told by the next digest.
// NOT CONFIRMED BY THE OWNER: the number below is a proposal.
import { isSameBrasiliaDay } from '../../common/clock/brasilia-time.js';

/** (c) Days in a row an account's digest may fail before its events are no longer kept. */
export const DIGEST_FAILED_DAYS_BEFORE_SKIP = 7;

export interface DigestRules {
  failedDaysBeforeSkip: number;
}

export const DIGEST_RULES: DigestRules = {
  failedDaysBeforeSkip: DIGEST_FAILED_DAYS_BEFORE_SKIP,
};

/** What the job knows when it decides whether a run is due. */
export interface DigestRunFacts {
  now: Date;
  /** When the latest first run (PRIME) started; null before any. */
  primeStartedAt: Date | null;
  /** That run has not finished. */
  primeOpen: boolean;
  /** The latest instant a process was seen with the switch off; null: never. */
  offSeenAt: Date | null;
  /** The `upTo` of the newest FINISHED run; null before the first. */
  coveredUpTo: Date | null;
  /** The newest completed daily update (BR-004-23); null before the first. */
  latestUpdateAt: Date | null;
  /** Today already has a SEND run, finished or not (BR-008-23). */
  sendOpenedToday: boolean;
}

export type DigestRunDecision = 'PRIME' | 'CONTINUE_PRIME' | 'SEND' | 'NONE';

export function decideDigestRun(facts: DigestRunFacts): DigestRunDecision {
  const { now, primeStartedAt, offSeenAt, coveredUpTo, latestUpdateAt } = facts;

  // Never primed, or switched off since: start fresh.
  if (!primeStartedAt || (offSeenAt && offSeenAt > primeStartedAt)) return 'PRIME';
  if (facts.primeOpen) return 'CONTINUE_PRIME';

  // BR-008-25: only today's completed update, and only one the last run did not cover.
  const due =
    !facts.sendOpenedToday &&
    latestUpdateAt !== null &&
    isSameBrasiliaDay(latestUpdateAt, now) &&
    (!coveredUpTo || latestUpdateAt > coveredUpTo);
  return due ? 'SEND' : 'NONE';
}

/**
 * Whether the latest first run missed a follow it should have recorded: one begun before it
 * started, of an account it left no cut-off for (the account was not paged, or could not be
 * recorded). What such a follow matches is recorded then, and not told.
 */
export function missedByFirstRun(
  followedAt: Date,
  cutoffAt: Date | null,
  primeStartedAt: Date | null,
): boolean {
  if (!primeStartedAt || followedAt >= primeStartedAt) return false;
  return !cutoffAt || cutoffAt < primeStartedAt;
}

/**
 * (c): whether the day that has just failed is the one after which the account's events are no longer
 * kept. `failedDaysBefore`: the days in a row it had already failed.
 */
export function skipsToPresent(
  failedDaysBefore: number,
  rules: DigestRules = DIGEST_RULES,
): boolean {
  return failedDaysBefore + 1 >= rules.failedDaysBeforeSkip;
}
