// SPEC-004 BR-004-27, BR-004-28: the two things the admins' view says that a run does not store.
import { describe, expect, it } from 'vitest';
import {
  isNationalHolidayRun,
  isRunBlocked,
  isRunInProgress,
  runEndedAt,
} from './import-run-view.js';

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

describe('isRunBlocked (BR-004-20, BR-004-27)', () => {
  const run = (
    outcome: string,
    over: { collection?: boolean; progress?: string | null; codes?: string[] } = {},
  ) => ({
    outcome,
    collection: { blocked: over.collection ?? false },
    progress: { blocked: over.progress ?? null },
    failureReasons: over.codes ?? [],
  });

  it('is a blocked detail collection of an applied list', () => {
    expect(isRunBlocked(run('SUCCESS', { collection: true }))).toBe(true);
    expect(isRunBlocked(run('SUCCESS'))).toBe(false);
  });

  it('is a block on the list download, which ends the day', () => {
    expect(
      isRunBlocked(run('FAILED', { progress: 'HTTP_403', codes: ['HTTP_403', 'LIST_BLOCKED'] })),
    ).toBe(true);
  });

  it('is a block recorded on a run the day was not closed for yet', () => {
    expect(isRunBlocked(run('RUNNING', { progress: 'CHALLENGE_PAGE' }))).toBe(true);
  });

  it('is the code alone, on a row that carries no progress of the block', () => {
    expect(isRunBlocked(run('FAILED', { codes: ['LIST_BLOCKED'] }))).toBe(true);
  });

  it('is not any other failure', () => {
    expect(isRunBlocked(run('FAILED', { codes: ['TIMEOUT', 'LIST_UNREACHABLE'] }))).toBe(false);
    expect(isRunBlocked(run('RUNNING'))).toBe(false);
  });

  it('says nothing of the list download once a list was applied', () => {
    expect(isRunBlocked(run('SUCCESS', { progress: 'HTTP_403', codes: ['LIST_BLOCKED'] }))).toBe(
      false,
    );
  });
});

describe('runEndedAt (BR-004-23, BR-004-27)', () => {
  const APPLIED = new Date('2026-11-23T09:09:00.000Z');
  const COMPLETED = new Date('2026-11-23T11:47:00.000Z');

  it('is when the daily update completed, not when the list was applied', () => {
    expect(
      runEndedAt({ outcome: 'SUCCESS', finishedAt: APPLIED, updateCompletedAt: COMPLETED }),
    ).toEqual(COMPLETED);
  });

  it('is nothing yet while the collection pass of an applied list has not ended', () => {
    expect(
      runEndedAt({ outcome: 'SUCCESS', finishedAt: APPLIED, updateCompletedAt: null }),
    ).toBeNull();
  });

  it.each(['FAILED', 'REJECTED_LIST', 'NO_NEW_LIST', 'NO_UPDATE'] as const)(
    'is when a %s day was decided',
    (outcome) => {
      expect(runEndedAt({ outcome, finishedAt: APPLIED, updateCompletedAt: null })).toEqual(
        APPLIED,
      );
    },
  );

  it('is nothing for a run not decided yet', () => {
    expect(
      runEndedAt({ outcome: 'RUNNING', finishedAt: null, updateCompletedAt: null }),
    ).toBeNull();
  });
});
