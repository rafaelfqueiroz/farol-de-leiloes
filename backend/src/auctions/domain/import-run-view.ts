// SPEC-004 BR-004-27, BR-004-28: what the admins' view says about a run beyond what it stores.
// Pure (AR-05): the calendar's answer arrives as an argument.
import { LIST_BLOCKED } from './import-schedule.js';

/**
 * BR-004-23: a run is in progress while undecided, and also once its list is applied and the daily
 * update is not complete (the day's collection pass has not ended).
 */
export function isRunInProgress(run: { outcome: string; updateCompletedAt: Date | null }): boolean {
  return run.outcome === 'RUNNING' || (run.outcome === 'SUCCESS' && run.updateCompletedAt === null);
}

/**
 * Whether a NO_UPDATE day was a national holiday (BR-004-31). The reason recorded when the day
 * ended says `WEEKEND` for a holiday that fell on a weekend, so the calendar is asked as well;
 * a recorded `HOLIDAY` stands even if the calendar was edited since.
 */
export function isNationalHolidayRun(
  run: { outcome: string; nonBusinessReason: 'WEEKEND' | 'HOLIDAY' | null },
  inHolidayCalendar: boolean,
): boolean {
  return run.outcome === 'NO_UPDATE' && (run.nonBusinessReason === 'HOLIDAY' || inHolidayCalendar);
}

/**
 * BR-004-20, BR-004-27: whether Caixa blocked the run, at either of the two places it can: the
 * detail collection of an applied list (the stored flag), or the list download, which ends the day
 * and is recorded as the block on the run's progress and the `LIST_BLOCKED` code. A recorded block
 * counts even before the day was closed with its code. For the admins' view only: the alerts and
 * the schedule read the stored fields.
 */
export function isRunBlocked(run: {
  outcome: string;
  collection: { blocked: boolean };
  progress: { blocked: string | null };
  failureReasons: readonly string[];
}): boolean {
  if (run.collection.blocked) return true;
  // an applied list was not blocked on its way in
  return (
    run.outcome !== 'SUCCESS' &&
    (run.progress.blocked !== null || run.failureReasons.includes(LIST_BLOCKED))
  );
}

/**
 * BR-004-23, BR-004-27: when the run ended, for the admins' view. An applied run ends with its
 * daily update, after the detail collection pass: `finishedAt` of a SUCCESS run is only when the
 * list was applied, so it has no end until the update completes. Any other outcome ends when the
 * day was decided (`finishedAt`; null while RUNNING).
 */
export function runEndedAt(run: {
  outcome: string;
  finishedAt: Date | null;
  updateCompletedAt: Date | null;
}): Date | null {
  return run.outcome === 'SUCCESS' ? run.updateCompletedAt : run.finishedAt;
}
