// SPEC-004 BR-004-27, BR-004-28: the BFF path and answer of the admins' Import Runs, validated
// where they enter the screen (AR-36). Dates, counts and codes only: nothing personal (SC-15).
import { z } from 'zod';

/** AR-35: the product's list page size. */
export const PAGE_SIZE = 20;

export const importRunsPath = (page: number) =>
  `/api/admin/import-runs?page=${page}&pageSize=${PAGE_SIZE}`;

const count = z.number().int().nonnegative();

export const importRunSchema = z.object({
  /** `YYYY-MM-DD`, the run's Brasília day (AR-22). */
  brasiliaDate: z.string(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  // a text, not an enum: a result added to the API must not break the whole list
  outcome: z.string(),
  listGeneratedOn: z.string().nullable(),
  rowCount: count,
  newCount: count,
  changedCount: count,
  unavailableCount: count,
  activeCount: count,
  detailsCollected: count,
  detailsFailed: count,
  blocked: z.boolean(),
  failureReasons: z.array(z.string()),
  inProgress: z.boolean(),
  nationalHoliday: z.boolean(),
});
export type ImportRun = z.infer<typeof importRunSchema>;

export const importRunsPageSchema = z.object({
  items: z.array(importRunSchema),
  total: count,
});
