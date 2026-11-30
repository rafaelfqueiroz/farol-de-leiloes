// SPEC-004 BR-004-27, BR-004-28: the Import Runs of the E2E stack, so /admin/imports has every
// result to show and more than one page. The stack runs no import (test/e2e-stack/main.ts): these
// rows are written by the seed only. Made-up dates, counts and codes (TS-27). Brasília is UTC-3 on
// these dates.
import type { ImportOutcome } from '../../src/auctions/import-runs/import-run.js';

export interface SeedImportRun {
  brasiliaDate: string;
  startedAt: Date;
  finishedAt: Date;
  outcome: ImportOutcome;
  listGeneratedAt: string | null;
  listRows: number;
  counts: { new: number; changed: number; unavailable: number; active: number };
  detailCollection: {
    collected: number;
    failed: number;
    blocked: boolean;
    pages: number;
    requests: number;
  };
  failureReasons: string[];
  nonBusinessReason: 'WEEKEND' | 'HOLIDAY' | null;
  /** Null on an applied run: the day's collection pass has not ended (BR-004-23). */
  updateCompletedAt: Date | null;
}

const NO_COUNTS = { new: 0, changed: 0, unavailable: 0, active: 0 };
const NO_COLLECTION = { collected: 0, failed: 0, blocked: false, pages: 0, requests: 0 };

const dayOf = (day: number) => `2026-11-${String(day).padStart(2, '0')}`;
/** `HH:mm` in Brasília on that day. */
const at = (day: number, time: string) => new Date(`${dayOf(day)}T${time}:00-03:00`);

function ended(
  day: number,
  start: string,
  end: string,
  outcome: ImportOutcome,
  over: Partial<SeedImportRun> = {},
): SeedImportRun {
  return {
    brasiliaDate: dayOf(day),
    startedAt: at(day, start),
    finishedAt: at(day, end),
    outcome,
    listGeneratedAt: null,
    listRows: 0,
    counts: NO_COUNTS,
    detailCollection: NO_COLLECTION,
    failureReasons: [],
    nonBusinessReason: null,
    updateCompletedAt: null,
    ...over,
  };
}

function applied(
  day: number,
  [start, end]: [string, string],
  rows: number,
  [added, changed, unavailable, active]: [number, number, number, number],
  [collected, failed]: [number, number],
  over: Partial<SeedImportRun> = {},
): SeedImportRun {
  // as the importer stores it: `finishedAt` is the apply, minutes after the start; the run ends
  // when the update completes, after the collection pass (BR-004-23)
  const appliedAt = new Date(at(day, start).getTime() + 8 * 60_000);
  return ended(day, start, end, 'SUCCESS', {
    finishedAt: appliedAt,
    listGeneratedAt: dayOf(day),
    listRows: rows,
    counts: { new: added, changed, unavailable, active },
    detailCollection: { collected, failed, blocked: false, pages: collected + failed, requests: 0 },
    updateCompletedAt: at(day, end),
    ...over,
  });
}

const noUpdate = (day: number, reason: 'WEEKEND' | 'HOLIDAY' = 'WEEKEND') =>
  ended(day, '06:00', '12:00', 'NO_UPDATE', {
    failureReasons: ['NO_NEW_LIST'],
    nonBusinessReason: reason,
  });

export const SEED_IMPORT_RUNS: readonly SeedImportRun[] = [
  applied(23, ['06:02', '06:09'], 31612, [168, 1032, 96, 29020], [611, 2], {
    updateCompletedAt: null,
  }),
  noUpdate(22),
  noUpdate(21),
  noUpdate(20, 'HOLIDAY'),
  ended(19, '06:00', '07:12', 'FAILED', {
    failureReasons: ['TIMEOUT', 'NETWORK', 'HTTP_STATUS', 'LIST_UNREACHABLE'],
  }),
  applied(18, ['06:01', '08:47'], 31540, [184, 1264, 142, 28975], [388, 0], {
    detailCollection: { collected: 388, failed: 0, blocked: true, pages: 389, requests: 0 },
  }),
  applied(17, ['06:03', '09:21'], 31498, [203, 1187, 160, 28944], [2204, 9]),
  ended(16, '06:02', '06:09', 'REJECTED_LIST', {
    listGeneratedAt: dayOf(16),
    listRows: 9760,
    failureReasons: ['TRUNCATED_LIST'],
  }),
  // a holiday on a Sunday: recorded as a weekend, "feriado" comes from the calendar
  noUpdate(15),
  noUpdate(14),
  ended(13, '06:00', '12:00', 'NO_NEW_LIST', { failureReasons: ['NO_NEW_LIST'] }),
  applied(12, ['06:01', '09:05'], 31455, [177, 1209, 153, 28901], [2150, 14]),
  applied(11, ['06:02', '09:17'], 31431, [181, 1150, 152, 28880], [2231, 6]),
  applied(10, ['06:00', '08:58'], 31402, [175, 1118, 151, 28851], [2176, 11]),
  applied(9, ['06:04', '09:33'], 31378, [190, 1342, 152, 28830], [2318, 12]),
  noUpdate(8),
  noUpdate(7),
  applied(6, ['06:02', '09:10'], 31340, [171, 1095, 142, 28790], [2097, 5]),
  applied(5, ['06:01', '09:02'], 31311, [166, 1060, 139, 28771], [2145, 8]),
  applied(4, ['06:03', '09:15'], 31284, [172, 1121, 138, 28742], [2088, 7]),
  applied(3, ['06:02', '09:04'], 31250, [169, 1077, 140, 28720], [2101, 4]),
  noUpdate(2, 'HOLIDAY'),
  noUpdate(1),
];
