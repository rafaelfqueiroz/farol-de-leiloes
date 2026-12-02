// SPEC-007 (#7) BR-007-09, BR-007-11, AR-15, AR-28 / AR-29: saved filters get a comparison name and
// a place, and the indexes that make both rules true however requests race.
//
//   savedfilters.nameKey   the name trimmed and lower-cased (pt-BR): "Natal casas" and "natal casas "
//                          are ONE name. Unique per user.
//   savedfilters.slot      which of the user's places 1..N the filter holds (N = the limit, AR-43).
//                          Unique per user: the index is what makes the limit atomic (AR-15, see
//                          SavedFiltersService.create). This is the seed: every filter that exists
//                          today holds a place, so an account with filters never starts empty.
//
// Existing data first:
//   - the stored name is trimmed;
//   - two filters of one user whose names collide by nameKey (case or spacing) keep the first
//     created as it is, and the later ones become "name (2)", "name (3)"... (the first free);
//   - each filter without a slot takes the lowest free positive number of its user, oldest first.
//     An account that is over today's limit keeps every filter (and every number); it simply
//     cannot add another until it is under the limit.
// Then the indexes, both PARTIAL on the field existing, so a filter the previous release writes
// (no nameKey, no slot: a rollback, AR-28) never collides with another such filter.
//
// AR-28 decision: the old exact `{ userId: 1, name: 1 }` unique index STAYS. It is compatible with
// the new ones (a nameKey duplicate is always refused by the new index; an exact duplicate by both),
// it is what keeps the previous release's own duplicate check working while it still runs, and
// dropping it is the contract step, once no release older than this one can be rolled back to.
//
// Idempotent (AR-29): only the users that still hold a filter without nameKey or slot are visited,
// and each write also requires the field to be absent, so a re-run, a run that died halfway or a
// concurrent write changes nothing it should not. createIndexes with the same keys and options is
// a no-op. The collection is named here, not reached through the schema (migration.ts), and the two
// key and trim rule of the name are this file's own copy of saved-filters/domain/saved-filter-name.ts
// (a migration keeps doing what it did when it was written; that spec holds those two equal). The
// suffix algorithm exists only here.
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import type { Migration } from './migration.js';

const COLLECTION = 'savedfilters';
const MAX_NAME_LENGTH = 100;

export const SAVED_FILTER_NAME_INDEXES: readonly mongo.IndexDescription[] = [
  {
    key: { userId: 1, nameKey: 1 },
    unique: true,
    partialFilterExpression: { nameKey: { $exists: true } },
  },
  {
    key: { userId: 1, slot: 1 },
    unique: true,
    partialFilterExpression: { slot: { $exists: true } },
  },
];

/** What the plan reads of a stored filter. */
export interface StoredFilterRow {
  readonly _id: unknown;
  readonly name?: unknown;
  readonly nameKey?: unknown;
  readonly slot?: unknown;
}

/** The fields to set on one filter (only what is still missing, plus the cleaned name). */
export interface BackfillStep {
  readonly _id: unknown;
  readonly set: { name?: string; nameKey?: string; slot?: number };
  /** The name changes by more than trimming: written first, so no exact name is ever taken twice. */
  readonly suffixed: boolean;
}

/** The base of a name that is only whitespace (BR-007-09: a saved filter always has a name). */
const DEFAULT_NAME = 'Filtro salvo';

function keyOf(name: string): string {
  return name.trim().toLocaleLowerCase('pt-BR');
}

/**
 * The writes that give one user's filters their nameKey and slot, from the user's filters in
 * creation order (oldest first). Pure.
 */
export function planBackfill(rows: readonly StoredFilterRow[]): BackfillStep[] {
  const keys = new Set<string>(); // final keys, held by a filter that already has one or was planned
  const exactNames = new Set<string>(); // every current exact name, so a rename never lands on one
  const slots = new Set<number>();
  for (const row of rows) {
    if (typeof row.nameKey === 'string') keys.add(row.nameKey);
    if (typeof row.name === 'string') exactNames.add(row.name);
    if (typeof row.slot === 'number') slots.add(row.slot);
  }

  const steps: BackfillStep[] = [];
  for (const row of rows) {
    const set: BackfillStep['set'] = {};
    let suffixed = false;
    if (typeof row.nameKey !== 'string') {
      const current = typeof row.name === 'string' ? row.name : '';
      // BR-007-09: a name is never empty; a whitespace-only one takes the default as its base.
      const trimmed = current.trim() || DEFAULT_NAME;
      let name = trimmed;
      // The first filter of a key keeps its trimmed name; a later one takes the first free
      // " (n)", one no filter holds as its exact name now either (the old exact index, below).
      for (let n = 2; keys.has(keyOf(name)) || (suffixed && exactNames.has(name)); n++) {
        const suffix = ` (${n})`;
        name = `${trimmed.slice(0, MAX_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`.trim();
        suffixed = true;
      }
      keys.add(keyOf(name));
      set.nameKey = keyOf(name);
      if (name !== current) set.name = name;
    }
    if (typeof row.slot !== 'number') {
      let slot = 1;
      while (slots.has(slot)) slot++;
      slots.add(slot);
      set.slot = slot;
    }
    if (Object.keys(set).length > 0) steps.push({ _id: row._id, set, suffixed });
  }
  // Renamed ones first: their new names are free of every current exact name, and a trim that
  // lands on another filter's exact name finds that filter already renamed.
  return [...steps.filter((s) => s.suffixed), ...steps.filter((s) => !s.suffixed)];
}

export interface BackfillCounts {
  users: number;
  filters: number;
  renamed: number;
}

export async function backfillSavedFilterNames(db: mongo.Db): Promise<BackfillCounts> {
  const collection = db.collection(COLLECTION);
  const users = await collection.distinct('userId', {
    $or: [{ nameKey: { $exists: false } }, { slot: { $exists: false } }],
  });
  const counts: BackfillCounts = { users: users.length, filters: 0, renamed: 0 };
  for (const userId of users) {
    const rows = await collection
      .find({ userId })
      .sort({ createdAt: 1, _id: 1 })
      .project<StoredFilterRow>({ name: 1, nameKey: 1, slot: 1 })
      .toArray();
    for (const step of planBackfill(rows)) {
      // Each field is written only while it is still absent (a concurrent run or write wins).
      const absent = Object.fromEntries(
        ['nameKey', 'slot'].filter((f) => f in step.set).map((f) => [f, { $exists: false }]),
      );
      const result = await collection.updateOne(
        { _id: step._id as never, ...absent },
        { $set: step.set },
      );
      if (result.modifiedCount > 0) {
        counts.filters++;
        if (step.set.name !== undefined) counts.renamed++;
      }
    }
  }
  return counts;
}

export async function createSavedFilterNameIndexes(db: mongo.Db): Promise<string[]> {
  return db.collection(COLLECTION).createIndexes([...SAVED_FILTER_NAME_INDEXES]);
}

export const savedFilterNames: Migration = {
  id: '0016-saved-filter-names',
  description:
    'saved filters: trimmed names, nameKey and slot backfilled (collisions get " (2)"...), unique indexes (SPEC-007)',
  async up(db) {
    const counts = await backfillSavedFilterNames(db);
    const indexes = await createSavedFilterNameIndexes(db);
    // Counts and index names only: no filter name reaches the log (SC-15).
    new Logger('Migrations').log(
      `0016-saved-filter-names ${JSON.stringify({ ...counts, indexes })}`,
    );
  },
};
