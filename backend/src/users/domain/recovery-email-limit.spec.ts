// BR-001-21, BR-001-22: recovery e-mails are limited per account. Hand-written expectations (TS-04).
import { describe, expect, it } from 'vitest';
import {
  claimRecoveryEmail,
  RECOVERY_EMAIL_WAIT_MS,
  RECOVERY_EMAIL_WINDOW_MS,
  RECOVERY_EMAILS_PER_WINDOW,
  type RecoveryEmailEntry,
  releaseRecoveryEmailWait,
} from './recovery-email-limit.js';

const NOW = new Date('2026-03-10T12:00:00.000Z');
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const minutes = (n: number): number => n * 60 * 1000;
const entry = (ms: number, waitReleased = false): RecoveryEmailEntry => ({
  at: ago(ms),
  waitReleased,
});

describe('the recovery e-mail limits of one account', () => {
  it('is one every 2 minutes and 5 per hour', () => {
    expect(RECOVERY_EMAIL_WAIT_MS).toBe(minutes(2));
    expect(RECOVERY_EMAIL_WINDOW_MS).toBe(minutes(60));
    expect(RECOVERY_EMAILS_PER_WINDOW).toBe(5);
  });

  it('claims the first one', () => {
    expect(claimRecoveryEmail([], NOW)).toEqual([{ at: NOW, waitReleased: false }]);
  });

  it.each([
    ['the same instant', 0],
    ['1 millisecond short of 2 minutes', minutes(2) - 1],
  ])('refuses a claim at %s', (_label, ms) => {
    expect(claimRecoveryEmail([entry(ms)], NOW)).toBeNull();
  });

  it('claims again at exactly 2 minutes', () => {
    expect(claimRecoveryEmail([entry(minutes(2))], NOW)).toEqual([
      entry(minutes(2)),
      { at: NOW, waitReleased: false },
    ]);
  });

  it('does not wait for a released entry, even of the same instant', () => {
    expect(claimRecoveryEmail([entry(0, true)], NOW)).toEqual([
      entry(0, true),
      { at: NOW, waitReleased: false },
    ]);
  });

  it('refuses the 6th of an hour, released entries counted', () => {
    const five = [50, 40, 30, 20, 10].map((n) => entry(minutes(n), true));

    expect(claimRecoveryEmail(five, NOW)).toBeNull();
  });

  it('counts an entry until exactly 1 hour after it, and drops it then', () => {
    const rest = [40, 30, 20, 10].map((n) => entry(minutes(n)));

    expect(claimRecoveryEmail([entry(minutes(60) - 1), ...rest], NOW)).toBeNull();
    expect(claimRecoveryEmail([entry(minutes(60)), ...rest], NOW)).toEqual([
      ...rest,
      { at: NOW, waitReleased: false },
    ]);
  });

  it('a release marks only the entry of that instant that still waits', () => {
    const entries = [entry(minutes(10)), entry(0, true), entry(0)];

    expect(releaseRecoveryEmailWait(entries, NOW)).toEqual([
      entry(minutes(10)),
      entry(0, true),
      entry(0, true),
    ]);
    expect(releaseRecoveryEmailWait(entries, ago(minutes(5)))).toEqual(entries);
  });
});
