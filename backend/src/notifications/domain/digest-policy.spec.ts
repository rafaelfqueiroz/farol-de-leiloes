// SPEC-008 BR-008-22..BR-008-25 (#8): which run of the daily digest is due, and when an account that
// keeps failing is moved to the present. The three numbers here are proposals the owner has not
// confirmed (they are the module's named constants).
import { describe, expect, it } from 'vitest';
import {
  decideDigestRun,
  DIGEST_BACKLOG_DAYS,
  DIGEST_FAILED_DAYS_BEFORE_SKIP,
  DIGEST_FIRST_RUN_SILENT,
  DIGEST_RULES,
  type DigestRunFacts,
  skipsToPresent,
} from './digest-policy.js';

const iso = (text: string) => new Date(text);
const DAY = 86_400_000;
const ago = (from: Date, days: number) => new Date(from.getTime() - days * DAY);
// 06h41 Brasília.
const NOW = iso('2099-03-09T09:41:00.000Z');
const COMPLETED = iso('2099-03-09T09:40:00.000Z');
const YESTERDAY = iso('2099-03-08T09:40:00.000Z');

const facts = (changes: Partial<DigestRunFacts> = {}): DigestRunFacts => ({
  now: NOW,
  coveredUpTo: YESTERDAY,
  openPrimeUpTo: null,
  oldestUncoveredAt: COMPLETED,
  latestUpdateAt: COMPLETED,
  sendOpenedToday: false,
  ...changes,
});

describe('the rules as proposed (to be confirmed by the owner)', () => {
  it('silent first run, 7 days of backlog, 7 failed days', () => {
    expect([DIGEST_FIRST_RUN_SILENT, DIGEST_BACKLOG_DAYS, DIGEST_FAILED_DAYS_BEFORE_SKIP]).toEqual([
      true,
      7,
      7,
    ]);
    expect(DIGEST_RULES).toEqual({
      firstRunSilent: DIGEST_FIRST_RUN_SILENT,
      backlogDays: DIGEST_BACKLOG_DAYS,
      failedDaysBeforeSkip: DIGEST_FAILED_DAYS_BEFORE_SKIP,
    });
  });
});

describe('BR-008-22, BR-008-25: opening the day’s run', () => {
  it('a daily update completed today and not yet covered opens a SEND run', () => {
    expect(decideDigestRun(facts())).toBe('SEND');
  });

  it('BR-008-25: no completed update (failed, rejected, no list): no run', () => {
    expect(decideDigestRun(facts({ latestUpdateAt: null, oldestUncoveredAt: null }))).toBe('NONE');
  });

  it('BR-008-25: the newest completion was yesterday: no run today', () => {
    expect(decideDigestRun(facts({ latestUpdateAt: YESTERDAY, oldestUncoveredAt: null }))).toBe(
      'NONE',
    );
  });

  it('yesterday’s import run completing after midnight is today’s digest', () => {
    // 00h10 Brasília of 09/03.
    const late = iso('2099-03-09T03:10:00.000Z');
    expect(decideDigestRun(facts({ latestUpdateAt: late, oldestUncoveredAt: late }))).toBe('SEND');
  });

  it('a completion the last run already covered opens nothing', () => {
    expect(decideDigestRun(facts({ coveredUpTo: COMPLETED, oldestUncoveredAt: null }))).toBe(
      'NONE',
    );
  });

  it('BR-008-23: one SEND run a day, whatever completes later', () => {
    expect(decideDigestRun(facts({ sendOpenedToday: true }))).toBe('NONE');
  });
});

describe('(a) the first run', () => {
  const first = { coveredUpTo: null, oldestUncoveredAt: null };

  it('before any finished run, records what matches and sends nothing (PRIME)', () => {
    expect(decideDigestRun(facts(first))).toBe('PRIME');
    expect(decideDigestRun(facts({ ...first, latestUpdateAt: null }))).toBe('PRIME');
  });

  it('with the rule off, the first completed update is told at once', () => {
    const rules = { ...DIGEST_RULES, firstRunSilent: false };

    expect(decideDigestRun(facts(first), rules)).toBe('SEND');
    expect(decideDigestRun(facts({ ...first, latestUpdateAt: null }), rules)).toBe('NONE');
  });

  it('an unfinished PRIME run goes on', () => {
    expect(decideDigestRun(facts({ ...first, openPrimeUpTo: YESTERDAY }))).toBe('CONTINUE_PRIME');
  });
});

describe('(b) off and on again', () => {
  const backlog = ago(NOW, DIGEST_BACKLOG_DAYS);

  it('an uncovered update up to the limit old: the events carry over', () => {
    expect(decideDigestRun(facts({ coveredUpTo: ago(NOW, 20), oldestUncoveredAt: backlog }))).toBe(
      'SEND',
    );
  });

  it('an uncovered update older than the limit: prime again', () => {
    const older = new Date(backlog.getTime() - 1);

    expect(decideDigestRun(facts({ coveredUpTo: ago(NOW, 20), oldestUncoveredAt: older }))).toBe(
      'PRIME',
    );
  });

  it('an import outage does not count: no update completed, nothing to prime for', () => {
    expect(
      decideDigestRun(
        facts({ coveredUpTo: ago(NOW, 30), oldestUncoveredAt: null, latestUpdateAt: ago(NOW, 30) }),
      ),
    ).toBe('NONE');
  });

  it('a PRIME left unfinished for longer than the limit is not resumed: a new one starts', () => {
    const stale = new Date(backlog.getTime() - 1);

    expect(
      decideDigestRun(
        facts({ coveredUpTo: ago(NOW, 20), openPrimeUpTo: stale, oldestUncoveredAt: stale }),
      ),
    ).toBe('PRIME');
    expect(decideDigestRun(facts({ openPrimeUpTo: backlog }))).toBe('CONTINUE_PRIME');
  });
});

describe('(c) an account that fails day after day', () => {
  it('keeps its events until the last of the failed days, then moves to the present', () => {
    expect(skipsToPresent(DIGEST_FAILED_DAYS_BEFORE_SKIP - 2)).toBe(false);
    expect(skipsToPresent(DIGEST_FAILED_DAYS_BEFORE_SKIP - 1)).toBe(true);
    expect(skipsToPresent(DIGEST_FAILED_DAYS_BEFORE_SKIP)).toBe(true);
    expect(skipsToPresent(0, { ...DIGEST_RULES, failedDaysBeforeSkip: 1 })).toBe(true);
  });
});
