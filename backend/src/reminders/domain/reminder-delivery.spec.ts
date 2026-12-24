// SPEC-007 BR-007-18, BR-007-19, BR-007-21 / SPEC-008 BR-008-09, BR-008-32: the decision table of
// delivery and date sync, with hand-computed instants (Brasília is UTC-3 all year, AR-23).
import { describe, expect, it } from 'vitest';
import {
  afterFailedSend,
  canStillWait,
  DRAIN_BATCH_SIZE,
  DRAIN_BUDGET_SECONDS,
  nextAttemptAfter,
  decideReminder,
  decideUnconfirmed,
  type PropertyFacts,
  type ReminderFacts,
} from './reminder-delivery.js';
import { ReminderCancelReason } from './reminder-state.js';

const DAY = 1440;
// 09/03/2027 10h00 Brasília = 13:00Z; the round moves to 16/03/2027 10h00 Brasília = 13:00Z.
const OLD_DATE = new Date('2027-03-09T13:00:00.000Z');
const NEW_DATE = new Date('2027-03-16T13:00:00.000Z');
const at = (iso: string) => new Date(iso);

const reminder = (overrides: Partial<ReminderFacts> = {}): ReminderFacts => ({
  roundLabel: '2º Leilão',
  dateAt: OLD_DATE,
  leadMinutes: DAY,
  sendAt: at('2027-03-08T13:00:00.000Z'),
  ...overrides,
});
const property = (date: Date | null, available = true, label = '2º Leilão'): PropertyFacts => ({
  available,
  rounds: [{ label, date }],
});

describe('decideReminder (BR-007-18, BR-007-19)', () => {
  it('AC: the 2nd round moves 09/03 -> 16/03 with a 1-day lead: sendAt 15/03 10h00 Brasília, still scheduled', () => {
    const decision = decideReminder({
      reminder: reminder(),
      property: property(NEW_DATE),
      now: at('2027-03-01T12:00:00.000Z'),
    });
    expect(decision).toEqual({
      action: 'MOVE',
      dateAt: NEW_DATE,
      sendAt: at('2027-03-15T13:00:00.000Z'),
      due: false,
    });
  });

  it('moved so the new send time is already past but the date is ahead: due now, not lost', () => {
    // 16/03 10h00 minus a 10-day lead = 06/03 10h00 Brasília (13:00Z), past at 10/03 12:00Z.
    const decision = decideReminder({
      reminder: reminder({ leadMinutes: 10 * DAY, sendAt: at('2027-02-27T13:00:00.000Z') }),
      property: property(NEW_DATE),
      now: at('2027-03-10T12:00:00.000Z'),
    });
    expect(decision).toEqual({
      action: 'MOVE',
      dateAt: NEW_DATE,
      sendAt: at('2027-03-06T13:00:00.000Z'),
      due: true,
    });
  });

  it('the date is the stored one: kept, due only when its send time has come', () => {
    const input = { reminder: reminder(), property: property(OLD_DATE) };
    expect(decideReminder({ ...input, now: at('2027-03-08T12:59:59.999Z') })).toEqual({
      action: 'KEEP',
      due: false,
    });
    expect(decideReminder({ ...input, now: at('2027-03-08T13:00:00.000Z') })).toEqual({
      action: 'KEEP',
      due: true,
    });
  });

  it('a second look at a synced reminder changes nothing (idempotent)', () => {
    const synced = reminder({ dateAt: NEW_DATE, sendAt: at('2027-03-15T13:00:00.000Z') });
    expect(
      decideReminder({
        reminder: synced,
        property: property(NEW_DATE),
        now: at('2027-03-01T12:00:00.000Z'),
      }),
    ).toEqual({ action: 'KEEP', due: false });
  });

  it('the property is unavailable: cancelled, PROPERTY_UNAVAILABLE', () => {
    expect(
      decideReminder({
        reminder: reminder(),
        property: property(OLD_DATE, false),
        now: at('2027-03-01T12:00:00.000Z'),
      }),
    ).toEqual({ action: 'CANCEL', reason: ReminderCancelReason.PROPERTY_UNAVAILABLE });
  });

  it('the property is gone: cancelled, PROPERTY_UNAVAILABLE', () => {
    expect(
      decideReminder({ reminder: reminder(), property: null, now: at('2027-03-01T12:00:00.000Z') }),
    ).toEqual({ action: 'CANCEL', reason: ReminderCancelReason.PROPERTY_UNAVAILABLE });
  });

  it.each([
    ['the round is gone', { available: true, rounds: [] }],
    ['another round only', property(OLD_DATE, true, '1º Leilão')],
    ['the round lost its date (open-ended)', property(null)],
  ])('%s: cancelled, DATE_REMOVED', (_name, facts) => {
    expect(
      decideReminder({
        reminder: reminder(),
        property: facts as PropertyFacts,
        now: at('2027-03-01T12:00:00.000Z'),
      }),
    ).toEqual({ action: 'CANCEL', reason: ReminderCancelReason.DATE_REMOVED });
  });

  it('unavailable wins over a removed round', () => {
    expect(
      decideReminder({
        reminder: reminder(),
        property: { available: false, rounds: [] },
        now: at('2027-03-01T12:00:00.000Z'),
      }),
    ).toEqual({ action: 'CANCEL', reason: ReminderCancelReason.PROPERTY_UNAVAILABLE });
  });

  it('a lead of zero found a few minutes after its date is still sent (the job runs every 15 minutes)', () => {
    const zero = reminder({ leadMinutes: 0, sendAt: OLD_DATE });
    expect(
      decideReminder({
        reminder: zero,
        property: property(OLD_DATE),
        now: at('2027-03-09T13:14:00.000Z'),
      }),
    ).toEqual({ action: 'KEEP', due: true });
  });

  it('the date passed beyond the grace (60 minutes): FAIL, DATE_PASSED', () => {
    const input = { reminder: reminder(), property: property(OLD_DATE) };
    expect(decideReminder({ ...input, now: at('2027-03-09T13:59:59.999Z') }).action).toBe('KEEP');
    expect(decideReminder({ ...input, now: at('2027-03-09T14:00:00.000Z') })).toEqual({
      action: 'FAIL',
      code: 'DATE_PASSED',
    });
  });

  it('the round moved to a date that has passed: FAIL, not a send', () => {
    expect(
      decideReminder({
        reminder: reminder(),
        property: property(at('2027-03-05T13:00:00.000Z')),
        now: at('2027-03-09T12:00:00.000Z'),
      }),
    ).toEqual({ action: 'FAIL', code: 'DATE_PASSED' });
  });

  describe('a fixed-time reminder (no round)', () => {
    const fixed = reminder({
      roundLabel: null,
      dateAt: null,
      leadMinutes: null,
      sendAt: at('2027-03-08T13:00:00.000Z'),
    });

    it('is kept while the property is active, due at its time', () => {
      expect(
        decideReminder({
          reminder: fixed,
          property: property(OLD_DATE),
          now: at('2027-03-08T13:00:00.000Z'),
        }),
      ).toEqual({ action: 'KEEP', due: true });
    });

    it('ignores the rounds of the property otherwise (no round to follow)', () => {
      expect(
        decideReminder({
          reminder: fixed,
          property: { available: true, rounds: [] },
          now: at('2027-03-01T12:00:00.000Z'),
        }),
      ).toEqual({ action: 'KEEP', due: false });
    });

    it('is cancelled when the property is unavailable or every round has passed', () => {
      const cancelled = { action: 'CANCEL', reason: ReminderCancelReason.PROPERTY_UNAVAILABLE };
      expect(
        decideReminder({
          reminder: fixed,
          property: property(OLD_DATE, false),
          now: at('2027-03-08T13:00:00.000Z'),
        }),
      ).toEqual(cancelled);
      expect(
        decideReminder({
          reminder: fixed,
          property: property(at('2027-03-07T13:00:00.000Z')),
          now: at('2027-03-08T13:00:00.000Z'),
        }),
      ).toEqual(cancelled);
    });
  });
});

describe('decideUnconfirmed (BR-001-04, BR-008-09)', () => {
  it('defers one hour while the date is ahead', () => {
    expect(
      decideUnconfirmed({ reminder: reminder(), now: at('2027-03-08T13:00:00.000Z') }),
    ).toEqual({ action: 'DEFER', nextAttemptAt: at('2027-03-08T14:00:00.000Z') });
  });

  it('fails once the property date has passed', () => {
    const input = { reminder: reminder() };
    expect(decideUnconfirmed({ ...input, now: at('2027-03-09T12:59:59.999Z') }).action).toBe(
      'DEFER',
    );
    expect(decideUnconfirmed({ ...input, now: at('2027-03-09T13:00:00.000Z') })).toEqual({
      action: 'FAIL',
      code: 'EMAIL_NOT_CONFIRMED',
    });
  });

  it('a fixed-time reminder fails 24 hours after its time', () => {
    const fixed = reminder({ roundLabel: null, dateAt: null, leadMinutes: null });
    expect(decideUnconfirmed({ reminder: fixed, now: at('2027-03-09T12:59:59.999Z') }).action).toBe(
      'DEFER',
    );
    expect(decideUnconfirmed({ reminder: fixed, now: at('2027-03-09T13:00:00.000Z') }).action).toBe(
      'FAIL',
    );
  });
});

describe('canStillWait (BR-008-32): how long a reminder that was not sent is still kept', () => {
  it('until the property date for a reminder of a round', () => {
    const input = { reminder: reminder() };
    expect(canStillWait({ ...input, now: at('2027-03-09T12:59:59.999Z') })).toBe(true);
    expect(canStillWait({ ...input, now: at('2027-03-09T13:00:00.000Z') })).toBe(false);
  });

  it('until 24 hours after its time for a fixed-time one', () => {
    const fixed = reminder({ roundLabel: null, dateAt: null, leadMinutes: null });
    expect(canStillWait({ reminder: fixed, now: at('2027-03-09T12:59:59.999Z') })).toBe(true);
    expect(canStillWait({ reminder: fixed, now: at('2027-03-09T13:00:00.000Z') })).toBe(false);
  });
});

describe('afterFailedSend (BR-008-32)', () => {
  it('retries below the cap and fails at it', () => {
    expect(afterFailedSend(1, 3)).toBe('RETRY');
    expect(afterFailedSend(2, 3)).toBe('RETRY');
    expect(afterFailedSend(3, 3)).toBe('FAIL');
    expect(afterFailedSend(4, 3)).toBe('FAIL');
  });
});

describe('nextAttemptAfter (BR-008-30, BR-008-32)', () => {
  const now = at('2027-03-08T13:00:00.000Z');

  it('waits 2 minutes after the first failed send', () => {
    expect(nextAttemptAfter(1, now)).toEqual(at('2027-03-08T13:02:00.000Z'));
  });

  it('waits 8 minutes after the second and every later one', () => {
    expect(nextAttemptAfter(2, now)).toEqual(at('2027-03-08T13:08:00.000Z'));
    expect(nextAttemptAfter(7, now)).toEqual(at('2027-03-08T13:08:00.000Z'));
  });

  it('counts an attempts number that was never stored as the first', () => {
    expect(nextAttemptAfter(0, now)).toEqual(at('2027-03-08T13:02:00.000Z'));
  });
});

describe('the drain of one run (BR-008-30)', () => {
  it('reads 50 at a time and starts no new send after 50 seconds, before the next run', () => {
    expect(DRAIN_BATCH_SIZE).toBe(50);
    expect(DRAIN_BUDGET_SECONDS).toBe(50);
  });
});
