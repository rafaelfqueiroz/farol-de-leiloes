// SPEC-007 BR-007-13..16, BR-007-20 / TS-04, TS-08: the send time and the refusals, over tables of
// hand-computed instants. Brazil has no DST, so a day is 1440 minutes in every month.
import { describe, expect, it } from 'vitest';
import {
  isValidLeadMinutes,
  MAX_LEAD_MINUTES,
  planFixedTime,
  planLeadChange,
  planLegacyReminder,
  planReminder,
  sendAtOf,
} from './reminder-schedule.js';

const at = (iso: string) => new Date(iso);
// Brasília is UTC-3: 10h00 there is 13:00Z.
const FIRST = at('2027-03-02T13:00:00.000Z'); // 02/03/2027 10h00 Brasília
const SECOND = at('2027-03-09T13:00:00.000Z'); // 09/03/2027 10h00 Brasília
const NOW = at('2027-02-20T12:00:00.000Z');
const property = (overrides: Record<string, unknown> = {}) => ({
  available: true,
  rounds: [
    { label: '1º Leilão', date: FIRST },
    { label: '2º Leilão', date: SECOND },
  ],
  ...overrides,
});

describe('sendAtOf', () => {
  it('BR-007-14: the 2nd round on 09/03 at 10h00 with a 1-day lead is 08/03 at 10h00 Brasília', () => {
    expect(sendAtOf(SECOND, 1440)).toEqual(at('2027-03-08T13:00:00.000Z'));
  });

  it('BR-007-15: a lead of zero is the date itself', () => {
    expect(sendAtOf(SECOND, 0)).toEqual(SECOND);
  });

  it('counts minutes across a month end (28 days in February 2027)', () => {
    // 01/03/2027 13:00Z minus 2 days 3 hours 30 minutes (3090 min) = 27/02/2027 09:30Z
    expect(sendAtOf(at('2027-03-01T13:00:00.000Z'), 3090)).toEqual(at('2027-02-27T09:30:00.000Z'));
  });
});

describe('isValidLeadMinutes', () => {
  it.each([0, 1, 1440, MAX_LEAD_MINUTES])('BR-007-15: accepts %s', (value) => {
    expect(isValidLeadMinutes(value)).toBe(true);
  });

  it.each([-1, 1.5, MAX_LEAD_MINUTES + 1, Number.NaN, Number.POSITIVE_INFINITY, '60', null])(
    'refuses %s',
    (value) => {
      expect(isValidLeadMinutes(value)).toBe(false);
    },
  );

  it('the longest lead is 366 days', () => {
    expect(MAX_LEAD_MINUTES).toBe(527_040);
  });
});

describe('planReminder', () => {
  const plan = (overrides: Record<string, unknown> = {}) =>
    planReminder({
      property: property(),
      roundLabel: '2º Leilão',
      leadMinutes: 1440,
      now: NOW,
      ...overrides,
    });

  it('BR-007-14: plans the 2nd round with a 1-day lead', () => {
    expect(plan()).toEqual({
      ok: true,
      roundLabel: '2º Leilão',
      dateAt: SECOND,
      leadMinutes: 1440,
      sendAt: at('2027-03-08T13:00:00.000Z'),
    });
  });

  it('BR-007-16: the 1st and the 2nd round are two different reminders', () => {
    expect(plan({ roundLabel: '1º Leilão' })).toMatchObject({ ok: true, dateAt: FIRST });
    expect(plan({ roundLabel: '2º Leilão' })).toMatchObject({ ok: true, dateAt: SECOND });
  });

  it('BR-007-14: a send time exactly now, or before it, is refused; a minute after is accepted', () => {
    // 2º Leilão minus 17 days 1 hour = 20/02/2027 12:00Z = NOW
    const lead = 17 * 1440 + 60;
    expect(plan({ leadMinutes: lead })).toEqual({ ok: false, code: 'REMINDER_DATE_IN_PAST' });
    expect(plan({ leadMinutes: lead + 1 })).toEqual({ ok: false, code: 'REMINDER_DATE_IN_PAST' });
    expect(plan({ leadMinutes: lead - 1 })).toMatchObject({ ok: true });
  });

  it('BR-007-13: a round whose date has passed is refused', () => {
    const rounds = [
      { label: '1º Leilão', date: at('2027-02-10T13:00:00.000Z') },
      { label: '2º Leilão', date: SECOND },
    ];
    expect(
      plan({ property: property({ rounds }), roundLabel: '1º Leilão', leadMinutes: 0 }),
    ).toEqual({
      ok: false,
      code: 'REMINDER_DATE_IN_PAST',
    });
  });

  it('BR-007-13: a round that does not exist, or has no date, is REMINDER_ROUND_NOT_FOUND', () => {
    const open = property({ rounds: [{ label: 'Venda Direta', date: null }] });
    expect(plan({ roundLabel: '3º Leilão' })).toEqual({
      ok: false,
      code: 'REMINDER_ROUND_NOT_FOUND',
    });
    expect(plan({ property: open, roundLabel: 'Venda Direta' })).toEqual({
      ok: false,
      code: 'REMINDER_ROUND_NOT_FOUND',
    });
    expect(plan({ property: property({ rounds: [] }) })).toEqual({
      ok: false,
      code: 'REMINDER_ROUND_NOT_FOUND',
    });
  });

  it('BR-007-13: only an active property takes a reminder', () => {
    expect(plan({ property: property({ available: false }) })).toEqual({
      ok: false,
      code: 'AUCTION_NOT_ACTIVE',
    });
    const over = property({
      rounds: [{ label: '1º Leilão', date: at('2027-02-10T13:00:00.000Z') }],
    });
    expect(plan({ property: over })).toEqual({ ok: false, code: 'AUCTION_ALREADY_STARTED' });
  });

  it('BR-007-15: a lead time outside 0..527040 whole minutes is refused', () => {
    expect(plan({ leadMinutes: -1 })).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
    expect(plan({ leadMinutes: 1.5 })).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
  });
});

describe('planLegacyReminder', () => {
  const plan = (scheduledAt: string, overrides: Record<string, unknown> = {}) =>
    planLegacyReminder({
      property: property(),
      scheduledAt: at(scheduledAt),
      now: NOW,
      ...overrides,
    });

  it('maps a time to the earliest round at or after it, with the lead that lands on it', () => {
    // 01/03 13:00Z is 1 day before the 1º Leilão (02/03).
    expect(plan('2027-03-01T13:00:00.000Z')).toEqual({
      ok: true,
      roundLabel: '1º Leilão',
      dateAt: FIRST,
      leadMinutes: 1440,
      sendAt: at('2027-03-01T13:00:00.000Z'),
    });
    // 03/03 is after the 1st round, so it is the 2nd: 6 days before 09/03.
    expect(plan('2027-03-03T13:00:00.000Z')).toMatchObject({
      roundLabel: '2º Leilão',
      leadMinutes: 6 * 1440,
    });
  });

  it('a time exactly at a round is that round with a lead of zero', () => {
    expect(plan('2027-03-02T13:00:00.000Z')).toMatchObject({
      roundLabel: '1º Leilão',
      leadMinutes: 0,
      sendAt: FIRST,
    });
  });

  it('rounds the lead down to whole minutes: the send time is at most a minute after the time asked', () => {
    // 30 seconds past 12:59 -> 29.5 minutes before 13:00 -> lead 29, send 12:31:00... computed:
    // date 13:00:00 - scheduledAt 12:30:30 = 29.5 min -> 29 min -> sendAt 12:31:00
    expect(plan('2027-03-02T12:30:30.000Z')).toMatchObject({
      leadMinutes: 29,
      sendAt: at('2027-03-02T12:31:00.000Z'),
    });
  });

  it('works whatever the order the rounds are stored in', () => {
    const reversed = property({
      rounds: [
        { label: '2º Leilão', date: SECOND },
        { label: '1º Leilão', date: FIRST },
      ],
    });
    expect(plan('2027-03-01T13:00:00.000Z', { property: reversed })).toMatchObject({
      roundLabel: '1º Leilão',
    });
  });

  it('ignores an open-ended round (no date to count back from)', () => {
    const mixed = property({
      rounds: [
        { label: 'Venda Direta', date: null },
        { label: '1º Leilão', date: FIRST },
      ],
    });
    expect(plan('2027-03-01T13:00:00.000Z', { property: mixed })).toMatchObject({
      roundLabel: '1º Leilão',
    });
  });

  it('keeps the old refusals', () => {
    expect(plan('2027-02-20T12:00:00.000Z')).toEqual({ ok: false, code: 'REMINDER_DATE_IN_PAST' });
    expect(plan('2027-03-09T13:00:01.000Z')).toEqual({
      ok: false,
      code: 'REMINDER_AFTER_AUCTION_START',
    });
    expect(plan('2027-03-01T13:00:00.000Z', { property: property({ rounds: [] }) })).toEqual({
      ok: false,
      code: 'AUCTION_START_DATE_MISSING',
    });
    expect(
      plan('2027-03-01T13:00:00.000Z', {
        property: property({ rounds: [{ label: 'Venda Direta', date: null }] }),
      }),
    ).toEqual({ ok: false, code: 'AUCTION_START_DATE_MISSING' });
  });

  it('an inactive property takes none, as on the new shape', () => {
    expect(plan('2027-03-01T13:00:00.000Z', { property: property({ available: false }) })).toEqual({
      ok: false,
      code: 'AUCTION_NOT_ACTIVE',
    });
  });

  it('refuses a lead longer than a year and a day', () => {
    const far = property({
      rounds: [{ label: '1º Leilão', date: at('2029-03-01T13:00:00.000Z') }],
    });
    expect(plan('2027-03-01T13:00:00.000Z', { property: far })).toEqual({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('planLeadChange', () => {
  it('BR-007-20: recomputes the send time from the stored date', () => {
    expect(planLeadChange({ dateAt: SECOND, leadMinutes: 60, now: NOW })).toEqual({
      ok: true,
      sendAt: at('2027-03-09T12:00:00.000Z'),
    });
  });

  it('refuses a send time not after now, and a lead out of range', () => {
    expect(planLeadChange({ dateAt: SECOND, leadMinutes: 30 * 1440, now: NOW })).toEqual({
      ok: false,
      code: 'REMINDER_DATE_IN_PAST',
    });
    expect(planLeadChange({ dateAt: SECOND, leadMinutes: -5, now: NOW })).toEqual({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('planFixedTime', () => {
  it('a fixed-time legacy reminder takes the time when it is ahead, and refuses one that is not', () => {
    expect(planFixedTime({ property: property(), scheduledAt: SECOND, now: NOW })).toEqual({
      ok: true,
      sendAt: SECOND,
    });
    expect(planFixedTime({ property: property(), scheduledAt: NOW, now: NOW })).toEqual({
      ok: false,
      code: 'REMINDER_DATE_IN_PAST',
    });
  });

  it('BR-007-13: refuses a property that is not active', () => {
    expect(
      planFixedTime({ property: property({ available: false }), scheduledAt: SECOND, now: NOW }),
    ).toEqual({ ok: false, code: 'AUCTION_NOT_ACTIVE' });
  });

  it('BR-007-15: refuses a time more than the longest lead time (366 days) from now', () => {
    const limit = new Date(NOW.getTime() + 366 * 24 * 60 * 60_000);
    expect(planFixedTime({ property: property(), scheduledAt: limit, now: NOW })).toEqual({
      ok: true,
      sendAt: limit,
    });
    expect(
      planFixedTime({
        property: property(),
        scheduledAt: new Date(limit.getTime() + 1),
        now: NOW,
      }),
    ).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
  });
});
