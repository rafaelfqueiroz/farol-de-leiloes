import { describe, expect, it } from 'vitest';
import { listApplied, listRead, reasonsOf, resultOf, type ReasonKey } from './import-run-view';

// SPEC-004 BR-004-27: how a run is read, as a table of cases.
const key = (value: ReasonKey) => value;
const run = (over: Partial<Parameters<typeof reasonsOf>[0]> = {}) => ({
  outcome: 'SUCCESS',
  inProgress: false,
  blocked: false,
  failureReasons: [] as string[],
  ...over,
});

describe('resultOf', () => {
  it.each([
    ['SUCCESS', false, 'SUCCESS', 'onTime'],
    ['SUCCESS', true, 'RUNNING', 'neutral'],
    ['RUNNING', true, 'RUNNING', 'neutral'],
    ['FAILED', false, 'FAILED', 'late'],
    ['REJECTED_LIST', false, 'REJECTED_LIST', 'late'],
    ['NO_NEW_LIST', false, 'NO_NEW_LIST', 'late'],
    ['NO_UPDATE', false, 'NO_UPDATE', 'neutral'],
    ['toString', false, 'UNKNOWN', 'neutral'],
  ])('%s (in progress: %s) is %s, %s', (outcome, inProgress, expected, tone) => {
    expect(resultOf({ outcome, inProgress })).toEqual({ key: expected, tone });
  });
});

describe('reasonsOf', () => {
  it('has nothing to tell of a clean success', () => {
    expect(reasonsOf(run(), key)).toBeNull();
  });

  it('has nothing to tell of a no-update day (BR-004-03)', () => {
    expect(
      reasonsOf(run({ outcome: 'NO_UPDATE', failureReasons: ['NO_NEW_LIST'] }), key),
    ).toBeNull();
  });

  it('warns of a blocked collection, which no code of the run says', () => {
    expect(reasonsOf(run({ blocked: true }), key)).toEqual({
      severity: 'warning',
      keys: ['COLLECTION_BLOCKED'],
    });
  });

  it('says a block on the list download first, never the detail collection’s sentence', () => {
    expect(
      reasonsOf(
        run({
          outcome: 'FAILED',
          blocked: true,
          failureReasons: ['CHALLENGE_PAGE', 'LIST_BLOCKED'],
        }),
        key,
      ),
    ).toEqual({ severity: 'error', keys: ['LIST_BLOCKED', 'CHALLENGE_PAGE'] });
  });

  it('says the list was blocked before the run carries the code', () => {
    expect(reasonsOf(run({ outcome: 'RUNNING', inProgress: true, blocked: true }), key)).toEqual({
      severity: 'warning',
      keys: ['LIST_BLOCKED'],
    });
  });

  it('says the codes of a successful day are the earlier attempts', () => {
    expect(reasonsOf(run({ failureReasons: ['TIMEOUT'] }), key)).toEqual({
      severity: 'warning',
      keys: ['EARLIER_ATTEMPTS', 'TIMEOUT'],
    });
  });

  it('warns while the run is not over', () => {
    expect(
      reasonsOf(run({ outcome: 'RUNNING', inProgress: true, failureReasons: ['NETWORK'] }), key),
    ).toEqual({ severity: 'warning', keys: ['NETWORK'] });
  });

  it('says a sentence once', () => {
    expect(
      reasonsOf(
        run({ outcome: 'FAILED', failureReasons: ['HTTP_403', 'HTTP_401'] }),
        () => 'the same sentence',
      )?.keys,
    ).toEqual(['HTTP_403']);
  });

  it('still says something of a failed day with no code', () => {
    expect(reasonsOf(run({ outcome: 'FAILED' }), key)).toEqual({
      severity: 'error',
      keys: ['UNKNOWN'],
    });
  });
});

describe('what a run has to show', () => {
  it('has counts only once its list was applied', () => {
    expect(listApplied({ outcome: 'SUCCESS' })).toBe(true);
    expect(listApplied({ outcome: 'RUNNING' })).toBe(false);
  });

  it('has a list when one was read, even with no date or no rows', () => {
    expect(listRead({ listGeneratedOn: null, rowCount: 12 })).toBe(true);
    expect(listRead({ listGeneratedOn: '2026-11-17', rowCount: 0 })).toBe(true);
    expect(listRead({ listGeneratedOn: null, rowCount: 0 })).toBe(false);
  });
});
