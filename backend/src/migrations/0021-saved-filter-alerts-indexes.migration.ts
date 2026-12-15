// SPEC-008 (#8) BR-008-14, BR-008-15, AR-27 / AR-29: the indexes of the saved-filter alert
// baselines, built by the deploy's migration step (DV-34) instead of relying on Mongoose's autoIndex:
//
//   savedfilteralerts { savedFilterId: 1 } unique: one baseline per saved filter, whatever races
//                     (BR-008-15); the owner-scoped reads and deletes by filter use it too
//   savedfilteralerts { userId: 1 }: the account's export and purge (SPEC-010 BR-010-15)
//
// Expand only (AR-28): the new collection and the new `alertsEnabled` paths of the saved filters
// are read tolerantly (a filter without them has alerts off), so no data is touched and the
// previous release still runs on the result. The id skips 0020 on purpose (the owner's numbering:
// 0020 belongs to the notification preferences, a separate change); the runner orders by id and
// never assumes the numbers are contiguous.
//
// The specs are the ones the schema declares (saved-filters/schemas/saved-filter-alert-indexes.spec.ts
// fails on any drift). Idempotent (AR-29): createIndexes with an index that already exists with
// the same keys and options is a no-op. It creates the collection when missing. The collection is
// named here, not reached through the schema (migration.ts). No document is read or written.
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import type { Migration } from './migration.js';

export const SAVED_FILTER_ALERTS_INDEXES: readonly mongo.IndexDescription[] = [
  { key: { savedFilterId: 1 }, unique: true },
  { key: { userId: 1 } },
];

/** Creates every index above; answers the index names per collection. */
export async function createSavedFilterAlertsIndexes(
  db: mongo.Db,
): Promise<Record<string, string[]>> {
  return {
    savedfilteralerts: await db
      .collection('savedfilteralerts')
      .createIndexes([...SAVED_FILTER_ALERTS_INDEXES]),
  };
}

export const savedFilterAlertsIndexes: Migration = {
  id: '0021-saved-filter-alerts-indexes',
  description:
    'savedfilteralerts: unique savedFilterId and the userId index for the alert baselines (SPEC-008)',
  async up(db) {
    const created = await createSavedFilterAlertsIndexes(db);
    // Index names only: no document content reaches the log (SC-15).
    new Logger('Migrations').log(`0021-saved-filter-alerts-indexes ${JSON.stringify(created)}`);
  },
};
