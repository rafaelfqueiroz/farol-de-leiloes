// SPEC-004 BR-004-27, BR-004-28: the two things the admins' view says that a run does not store.
import { describe, expect, it } from 'vitest';
import { isNationalHolidayRun, isRunInProgress } from './import-run-view.js';

const DONE = new Date('2026-11-23T12:00:00.000Z');

describe('isRunInProgress (BR-004-23, BR-004-27)', () => {
  it.each([
    ['RUNNING', null, true],
    // the list is applied and the collection pass has not ended: the daily update is not complete
    ['SUCCESS', null, true],
    ['SUCCESS', DONE, false],
    ['FAILED', null, false],
    ['REJECTED_LIST', null, false],
    ['NO_NEW_LIST', null, false],
    ['NO_UPDATE', null, false],
  ] as const)('%s with update completed at %s is %s', (outcome, updateCompletedAt, expected) => {
    expect(isRunInProgress({ outcome, updateCompletedAt })).toBe(expected);
  });
});

describe('isNationalHolidayRun (BR-004-03, BR-004-31)', () => {
  const run = (
    outcome: 'NO_UPDATE' | 'SUCCESS' | 'FAILED',
    nonBusinessReason: 'WEEKEND' | 'HOLIDAY' | null,
  ) => ({ outcome, nonBusinessReason });

  it('is the reason recorded when the day ended, whatever the calendar says since', () => {
    expect(isNationalHolidayRun(run('NO_UPDATE', 'HOLIDAY'), false)).toBe(true);
  });

  it('is also a holiday that fell on a weekend, which was recorded as a weekend', () => {
    expect(isNationalHolidayRun(run('NO_UPDATE', 'WEEKEND'), true)).toBe(true);
    expect(isNationalHolidayRun(run('NO_UPDATE', 'WEEKEND'), false)).toBe(false);
  });

  it('is said of a no-update day only', () => {
    expect(isNationalHolidayRun(run('SUCCESS', null), true)).toBe(false);
    expect(isNationalHolidayRun(run('FAILED', null), true)).toBe(false);
  });
});
