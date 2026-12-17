// BR-001-21, BR-001-22, SC-04: the account e-mails a person can ask for again (recovery and
// confirmation) are limited per account. Hand-written expectations (TS-04).
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_EMAIL_WAIT_MS,
  ACCOUNT_EMAIL_WINDOW_MS,
  ACCOUNT_EMAILS_PER_WINDOW,
  accountEmailRetryAfterSeconds,
  type AccountEmailEntry,
  claimAccountEmail,
  releaseAccountEmailWait,
} from './account-email-limit.js';

const NOW = new Date('2026-03-10T12:00:00.000Z');
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const minutes = (n: number): number => n * 60 * 1000;
const entry = (ms: number, waitReleased = false): AccountEmailEntry => ({
  at: ago(ms),
  waitReleased,
});

describe('the account e-mail limits of one account', () => {
  it('is one every 2 minutes and 5 per hour', () => {
    expect(ACCOUNT_EMAIL_WAIT_MS).toBe(minutes(2));
    expect(ACCOUNT_EMAIL_WINDOW_MS).toBe(minutes(60));
    expect(ACCOUNT_EMAILS_PER_WINDOW).toBe(5);
  });

  it('claims the first one', () => {
    expect(claimAccountEmail([], NOW)).toEqual([{ at: NOW, waitReleased: false }]);
  });

  it.each([
    ['the same instant', 0],
    ['1 millisecond short of 2 minutes', minutes(2) - 1],
  ])('refuses a claim at %s', (_label, ms) => {
    expect(claimAccountEmail([entry(ms)], NOW)).toBeNull();
  });

  it('claims again at exactly 2 minutes', () => {
    expect(claimAccountEmail([entry(minutes(2))], NOW)).toEqual([
      entry(minutes(2)),
      { at: NOW, waitReleased: false },
    ]);
  });

  it('does not wait for a released entry, even of the same instant', () => {
    expect(claimAccountEmail([entry(0, true)], NOW)).toEqual([
      entry(0, true),
      { at: NOW, waitReleased: false },
    ]);
  });

  it('refuses the 6th of an hour, released entries counted', () => {
    const five = [50, 40, 30, 20, 10].map((n) => entry(minutes(n), true));

    expect(claimAccountEmail(five, NOW)).toBeNull();
  });

  it('counts an entry until exactly 1 hour after it, and drops it then', () => {
    const rest = [40, 30, 20, 10].map((n) => entry(minutes(n)));

    expect(claimAccountEmail([entry(minutes(60) - 1), ...rest], NOW)).toBeNull();
    expect(claimAccountEmail([entry(minutes(60)), ...rest], NOW)).toEqual([
      ...rest,
      { at: NOW, waitReleased: false },
    ]);
  });

  it('a release marks only the entry of that instant that still waits', () => {
    const entries = [entry(minutes(10)), entry(0, true), entry(0)];

    expect(releaseAccountEmailWait(entries, NOW)).toEqual([
      entry(minutes(10)),
      entry(0, true),
      entry(0, true),
    ]);
    expect(releaseAccountEmailWait(entries, ago(minutes(5)))).toEqual(entries);
  });
});

describe('the seconds until the next account e-mail may be asked for', () => {
  const after = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);

  it.each([
    ['nothing held', [], 0],
    ['one just claimed: the 2-minute wait', [entry(0)], 120],
    ['1 millisecond into the wait, rounded up', [entry(1)], 120],
    ['1 second into the wait', [entry(1000)], 119],
    ['1 millisecond left, rounded up', [entry(minutes(2) - 1)], 1],
    ['exactly 2 minutes later', [entry(minutes(2))], 0],
    ['a released wait', [entry(0, true)], 0],
    // 5th newest is 8 minutes old: it leaves the hour 52 minutes from now (3120 s), after the wait
    [
      'the 5th of an hour, the hourly wait longer',
      [8, 6, 4, 2, 0].map((n) => entry(minutes(n))),
      3120,
    ],
    // oldest is 50 minutes old: 10 minutes left (600 s); every wait was released
    ['5 failed sends', [50, 40, 30, 20, 10].map((n) => entry(minutes(n), true)), 600],
    // oldest leaves in 30 s, the newest still waits 120 s
    [
      'the 5th of an hour, the 2-minute wait longer',
      [entry(minutes(60) - 30_000), ...[30, 20, 10, 0].map((n) => entry(minutes(n)))],
      120,
    ],
    [
      'an entry exactly 1 hour old no longer counts',
      [entry(minutes(60)), ...[40, 30, 20, 10].map((n) => entry(minutes(n)))],
      0,
    ],
    // out of order, as two server clocks can leave them: still the 5th newest (-40 min) that counts
    ['entries in any order', [10, 40, 20, 30, 5].map((n) => entry(minutes(n))), 1200],
  ] as const)('%s', (_label, entries, seconds) => {
    expect(accountEmailRetryAfterSeconds(entries, NOW)).toBe(seconds);
  });

  // The number is exactly what the claim does: refused one second before it, taken at it.
  it.each([
    ['the wait', [entry(1)]],
    ['the hour', [8, 6, 4, 2, 0].map((n) => entry(minutes(n)))],
    ['failed sends', [50, 40, 30, 20, 10].map((n) => entry(minutes(n), true))],
  ])('agrees with the claim after %s', (_label, entries) => {
    const seconds = accountEmailRetryAfterSeconds(entries, NOW);

    expect(claimAccountEmail(entries, after(seconds - 1))).toBeNull();
    expect(claimAccountEmail(entries, after(seconds))).not.toBeNull();
  });
});
