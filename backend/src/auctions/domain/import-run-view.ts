// SPEC-004 BR-004-27, BR-004-28: what the admins' view says about a run beyond what it stores.
// Pure (AR-05): the calendar's answer arrives as an argument.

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
