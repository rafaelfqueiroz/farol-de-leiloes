import { describe, expect, it } from 'vitest';
import {
  LEAD_SHORTCUTS,
  MAX_LEAD_MINUTES,
  isSendTimePast,
  leadMinutesOf,
  leadParts,
  sendAtOf,
} from './reminder-schedule';

// SPEC-007 BR-007-14, BR-007-15, AR-23, AR-24: the send time is the date minus the lead time, on
// instants. Brasília has no daylight saving time, so a day is always 1440 minutes; the values below
// are worked out by hand, and the file runs in several device zones (vitest.config.ts `dateTests`).
describe('leadMinutesOf', () => {
  it.each([
    ['30', 'minutes', 30],
    ['2', 'hours', 120],
    ['1', 'days', 1440],
    ['3', 'days', 4320],
    ['0', 'days', 0],
    ['366', 'days', 527_040],
    [' 7 ', 'days', 10_080],
    // leading zeros are not a value: they never make a small number "too long"
    ['0000000001', 'days', 1440],
    ['000', 'days', 0],
  ] as const)('%s %s is %i minutes', (amount, unit, minutes) => {
    expect(leadMinutesOf(amount, unit)).toBe(minutes);
  });

  it('is at most 366 days, the API limit (BR-007-15)', () => {
    expect(MAX_LEAD_MINUTES).toBe(527_040);
    expect(leadMinutesOf('367', 'days')).toBeNull();
    expect(leadMinutesOf('527041', 'minutes')).toBeNull();
    expect(leadMinutesOf('527040', 'minutes')).toBe(527_040);
  });

  it.each(['', '  ', '-1', '1.5', '1,5', 'abc', '1e3', '+2', '99999999999999999999'])(
    'refuses %j: only a whole number from zero counts',
    (amount) => {
      expect(leadMinutesOf(amount, 'days')).toBeNull();
    },
  );
});

describe('sendAtOf', () => {
  it('counts back from the date: 1 day before 10:00 in Brasília is 10:00 the day before', () => {
    // 2027-03-09 10:00 (UTC-3) is 13:00Z
    expect(sendAtOf('2027-03-09T13:00:00.000Z', 1440)).toBe('2027-03-08T13:00:00.000Z');
  });

  it('1 hour before', () => {
    expect(sendAtOf('2026-12-03T13:00:00.000Z', 60)).toBe('2026-12-03T12:00:00.000Z');
  });

  it('0 is the date itself', () => {
    expect(sendAtOf('2026-12-03T13:00:00.000Z', 0)).toBe('2026-12-03T13:00:00.000Z');
  });

  it('crosses a Brasília midnight: 90 minutes before 00:30 is 23:00 the day before', () => {
    // 2027-01-01 00:30 in Brasília is 03:30Z; 90 minutes earlier is 02:00Z = 31/12/2026 23:00
    expect(sendAtOf('2027-01-01T03:30:00.000Z', 90)).toBe('2027-01-01T02:00:00.000Z');
  });

  it('crosses the end of February in a leap year: 1 day before 01/03/2028 is 29/02/2028', () => {
    expect(sendAtOf('2028-03-01T13:00:00.000Z', 1440)).toBe('2028-02-29T13:00:00.000Z');
  });

  it('a week is 7 x 1440 minutes', () => {
    expect(sendAtOf('2027-03-16T13:00:00.000Z', 7 * 1440)).toBe('2027-03-09T13:00:00.000Z');
  });
});

describe('isSendTimePast', () => {
  const now = new Date('2026-12-02T12:00:00.000Z');

  it('is past when the send time is before now', () => {
    expect(isSendTimePast('2026-12-02T11:59:59.999Z', now)).toBe(true);
  });

  it('is past at the very moment, as the API refuses a send time that is not in the future', () => {
    expect(isSendTimePast('2026-12-02T12:00:00.000Z', now)).toBe(true);
  });

  it('is not past a millisecond later', () => {
    expect(isSendTimePast('2026-12-02T12:00:00.001Z', now)).toBe(false);
  });
});

describe('leadParts', () => {
  it.each([
    [0, 0, 'minutes'],
    [45, 45, 'minutes'],
    [60, 1, 'hours'],
    [90, 90, 'minutes'],
    [120, 2, 'hours'],
    [1440, 1, 'days'],
    [4320, 3, 'days'],
    [10_080, 7, 'days'],
    [1500, 25, 'hours'],
  ] as const)('%i minutes read as %i %s', (minutes, amount, unit) => {
    expect(leadParts(minutes)).toEqual({ amount, unit });
  });
});

describe('LEAD_SHORTCUTS', () => {
  it('are 1 hour, 1 day, 3 days and 1 week, the week as 7 days', () => {
    expect(LEAD_SHORTCUTS).toEqual([
      { key: 'hour', amount: 1, unit: 'hours' },
      { key: 'day', amount: 1, unit: 'days' },
      { key: 'threeDays', amount: 3, unit: 'days' },
      { key: 'week', amount: 7, unit: 'days' },
    ]);
  });
});
