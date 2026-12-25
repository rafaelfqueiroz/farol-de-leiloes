// SPEC-008 BR-008-22..BR-008-25 (#8): which run of the daily digest is due, when an account that
// keeps failing is moved to the present, and what a first run did not record.
import { describe, expect, it } from 'vitest';
import {
  decideDigestRun,
  DIGEST_FAILED_DAYS_BEFORE_SKIP,
  DIGEST_RULES,
  type DigestRunFacts,
  missedByFirstRun,
  skipsToPresent,
} from './digest-policy.js';

const iso = (text: string) => new Date(text);
const DAY = 86_400_000;
const ago = (from: Date, days: number) => new Date(from.getTime() - days * DAY);
// 06h41 Brasília.
const NOW = iso('2099-03-09T09:41:00.000Z');
const COMPLETED = iso('2099-03-09T09:40:00.000Z');
const YESTERDAY = iso('2099-03-08T09:40:00.000Z');
const FIRST = iso('2099-03-01T12:00:00.000Z');

/** A digest that has been on since its first run of 01/03. */
const facts = (changes: Partial<DigestRunFacts> = {}): DigestRunFacts => ({
  now: NOW,
  primeStartedAt: FIRST,
  primeOpen: false,
  offSeenAt: null,
  coveredUpTo: YESTERDAY,
  latestUpdateAt: COMPLETED,
  sendOpenedToday: false,
  ...changes,
});

describe('BR-008-22, BR-008-25: opening the day’s run', () => {
  it('a daily update completed today and not yet covered opens a SEND run', () => {
    expect(decideDigestRun(facts())).toBe('SEND');
  });

  it('BR-008-25: no completed update (failed, rejected, no list): no run', () => {
    expect(decideDigestRun(facts({ latestUpdateAt: null }))).toBe('NONE');
  });

  it('BR-008-25: the newest completion was yesterday: no run today', () => {
    expect(decideDigestRun(facts({ latestUpdateAt: YESTERDAY }))).toBe('NONE');
  });

  it('yesterday’s import run completing after midnight is today’s digest', () => {
    // 00h10 Brasília of 09/03.
    const late = iso('2099-03-09T03:10:00.000Z');
    expect(decideDigestRun(facts({ latestUpdateAt: late }))).toBe('SEND');
  });

  it('a completion the last run already covered opens nothing', () => {
    expect(decideDigestRun(facts({ coveredUpTo: COMPLETED }))).toBe('NONE');
  });

  it('BR-008-23: one SEND run a day, whatever completes later', () => {
    expect(decideDigestRun(facts({ sendOpenedToday: true }))).toBe('NONE');
  });

  it('BR-008-24: with the switch on, days without a run lose nothing: the next update is told', () => {
    expect(decideDigestRun(facts({ coveredUpTo: ago(NOW, 40) }))).toBe('SEND');
  });
});

describe('the first run is silent (owner, 2026-12-25)', () => {
  const never = { primeStartedAt: null, coveredUpTo: null };

  it('before any first run, records what matches and sends nothing (PRIME)', () => {
    expect(decideDigestRun(facts(never))).toBe('PRIME');
    expect(decideDigestRun(facts({ ...never, latestUpdateAt: null }))).toBe('PRIME');
  });

  it('an unfinished one goes on, however old', () => {
    const open = { ...never, primeStartedAt: ago(NOW, 30), primeOpen: true };

    expect(decideDigestRun(facts(open))).toBe('CONTINUE_PRIME');
  });
});

describe('after the switch was off, start fresh, always (owner, 2026-12-25)', () => {
  it('seen off since the last first run started: a new one, however short the pause', () => {
    const justNow = new Date(FIRST.getTime() + 1);

    expect(decideDigestRun(facts({ offSeenAt: justNow }))).toBe('PRIME');
    expect(decideDigestRun(facts({ offSeenAt: ago(NOW, 1), sendOpenedToday: true }))).toBe('PRIME');
  });

  it('off during a first run: not resumed, a new one starts', () => {
    expect(decideDigestRun(facts({ primeOpen: true, offSeenAt: YESTERDAY }))).toBe('PRIME');
  });

  it('an off seen before the last first run started changes nothing', () => {
    expect(decideDigestRun(facts({ offSeenAt: ago(FIRST, 1) }))).toBe('SEND');
    expect(decideDigestRun(facts({ offSeenAt: FIRST }))).toBe('SEND');
    expect(decideDigestRun(facts({ offSeenAt: ago(FIRST, 1), primeOpen: true }))).toBe(
      'CONTINUE_PRIME',
    );
  });
});

describe('what a first run did not record', () => {
  const before = ago(FIRST, 1);
  const later = new Date(FIRST.getTime() + 1);

  it('a follow older than the first run, of an account it left no cut-off for', () => {
    expect(missedByFirstRun(before, null, FIRST)).toBe(true);
    expect(missedByFirstRun(before, ago(FIRST, 5), FIRST)).toBe(true);
  });

  it('not a follow begun since, nor an account recorded or told since', () => {
    expect(missedByFirstRun(later, null, FIRST)).toBe(false);
    expect(missedByFirstRun(FIRST, null, FIRST)).toBe(false);
    expect(missedByFirstRun(before, FIRST, FIRST)).toBe(false);
    expect(missedByFirstRun(before, later, FIRST)).toBe(false);
  });

  it('nothing, before any first run', () => {
    expect(missedByFirstRun(before, null, null)).toBe(false);
  });
});

describe('(c) an account that fails day after day', () => {
  it('keeps its events until the last of the failed days, then moves to the present', () => {
    expect(DIGEST_FAILED_DAYS_BEFORE_SKIP).toBe(7);
    expect(DIGEST_RULES).toEqual({ failedDaysBeforeSkip: DIGEST_FAILED_DAYS_BEFORE_SKIP });
    expect(skipsToPresent(DIGEST_FAILED_DAYS_BEFORE_SKIP - 2)).toBe(false);
    expect(skipsToPresent(DIGEST_FAILED_DAYS_BEFORE_SKIP - 1)).toBe(true);
    expect(skipsToPresent(DIGEST_FAILED_DAYS_BEFORE_SKIP)).toBe(true);
    expect(skipsToPresent(0, { failedDaysBeforeSkip: 1 })).toBe(true);
  });
});
