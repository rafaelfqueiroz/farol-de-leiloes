// Fake Import Runs for the tests of /admin/imports (TS-27): counts and codes only.
export const importRun = (over: Record<string, unknown> = {}) => ({
  brasiliaDate: '2026-11-17',
  startedAt: '2026-11-17T09:03:00.000Z',
  endedAt: '2026-11-17T12:21:00.000Z',
  outcome: 'SUCCESS',
  listGeneratedOn: '2026-11-17',
  rowCount: 31498,
  newCount: 203,
  changedCount: 1187,
  unavailableCount: 160,
  activeCount: 28944,
  detailsCollected: 2204,
  detailsFailed: 9,
  blocked: false,
  failureReasons: [],
  inProgress: false,
  nationalHoliday: false,
  ...over,
});

/** A day that applied no list: no counts, only why. */
export const emptyDay = (brasiliaDate: string, over: Record<string, unknown> = {}) =>
  importRun({
    brasiliaDate,
    startedAt: `${brasiliaDate}T09:00:00.000Z`,
    endedAt: `${brasiliaDate}T14:00:00.000Z`,
    outcome: 'NO_UPDATE',
    listGeneratedOn: null,
    rowCount: 0,
    newCount: 0,
    changedCount: 0,
    unavailableCount: 0,
    activeCount: 0,
    detailsCollected: 0,
    detailsFailed: 0,
    ...over,
  });
