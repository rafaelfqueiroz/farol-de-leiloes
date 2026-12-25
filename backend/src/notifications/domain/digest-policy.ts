// SPEC-008 BR-008-22..BR-008-25, DL-008-17 (#8): which run of the daily digest is due, and when an
// account that keeps failing is moved to the present. Pure (AR-05): the instants are arguments.
//
// NOT CONFIRMED BY THE OWNER: the three constants below are proposals. Changing one changes the
// behaviour and nothing else.
import { isSameBrasiliaDay } from '../../common/clock/brasilia-time.js';

/** (a) The first run records what already matches and sends nothing; e-mails start at the next update. */
export const DIGEST_FIRST_RUN_SILENT = true;
/** (b) Days a completed update may stay untold (digest off, server down) before starting fresh. */
export const DIGEST_BACKLOG_DAYS = 7;
/** (c) Days in a row an account's digest may fail before its events are no longer kept. */
export const DIGEST_FAILED_DAYS_BEFORE_SKIP = 7;

export interface DigestRules {
  firstRunSilent: boolean;
  backlogDays: number;
  failedDaysBeforeSkip: number;
}

export const DIGEST_RULES: DigestRules = {
  firstRunSilent: DIGEST_FIRST_RUN_SILENT,
  backlogDays: DIGEST_BACKLOG_DAYS,
  failedDaysBeforeSkip: DIGEST_FAILED_DAYS_BEFORE_SKIP,
};

const DAY_MS = 86_400_000;

/** What the job knows when it decides whether a run is due. */
export interface DigestRunFacts {
  now: Date;
  /** The `upTo` of the newest FINISHED run of either kind; null before the first. */
  coveredUpTo: Date | null;
  /** The `upTo` of the newest unfinished PRIME run; null when there is none. */
  openPrimeUpTo: Date | null;
  /** The oldest completed daily update after `coveredUpTo`; null when none (or nothing covered). */
  oldestUncoveredAt: Date | null;
  /** The newest completed daily update (BR-004-23); null before the first. */
  latestUpdateAt: Date | null;
  /** Today already has a SEND run, finished or not (BR-008-23). */
  sendOpenedToday: boolean;
}

export type DigestRunDecision = 'PRIME' | 'CONTINUE_PRIME' | 'SEND' | 'NONE';

export function decideDigestRun(
  facts: DigestRunFacts,
  rules: DigestRules = DIGEST_RULES,
): DigestRunDecision {
  const { now, coveredUpTo, openPrimeUpTo, latestUpdateAt } = facts;
  const oldest = now.getTime() - rules.backlogDays * DAY_MS;
  const tooOld = (instant: Date) => instant.getTime() < oldest;

  if (openPrimeUpTo && !tooOld(openPrimeUpTo)) return 'CONTINUE_PRIME';
  if (coveredUpTo === null && rules.firstRunSilent) return 'PRIME';
  // (b): only a COMPLETED update counts, so an import outage never starts fresh.
  if (facts.oldestUncoveredAt && tooOld(facts.oldestUncoveredAt)) return 'PRIME';

  // BR-008-25: only today's completed update, and only one the last run did not cover.
  const due =
    !facts.sendOpenedToday &&
    latestUpdateAt !== null &&
    isSameBrasiliaDay(latestUpdateAt, now) &&
    (coveredUpTo === null || latestUpdateAt > coveredUpTo);
  return due ? 'SEND' : 'NONE';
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
