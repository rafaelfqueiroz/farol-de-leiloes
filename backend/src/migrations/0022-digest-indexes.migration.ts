// SPEC-008 (#8) BR-008-23, AR-27 / AR-29: the indexes of the daily digest, built by the deploy's
// migration step (DV-34) instead of relying on Mongoose's autoIndex:
//
//   digestdeliveries { userId: 1 } unique: one row per account, which settles two claims of a first
//                    row (BR-008-28)
//   digestdeliveries { day: 1, state: 1 }: the day's retries and expired claims
//   digestruns       { day: 1, kind: 1 } unique: one run a day and kind
//
// Expand only (AR-28): two new collections and their indexes; no document is read or written and
// the previous release runs on the result. A rollback is the previous image (AR-29): the indexes may
// stay.
//
// The specs are the ones the schemas declare (notifications/digest/schemas/digest-indexes.spec.ts
// fails on any drift). Idempotent (AR-29): createIndexes of an existing index is a no-op, and it
// creates a missing collection. The collections are named here, not reached through the schemas.
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import type { Migration } from './migration.js';

export const DIGEST_INDEXES: Readonly<
  Record<'digestdeliveries' | 'digestruns', readonly mongo.IndexDescription[]>
> = {
  digestdeliveries: [{ key: { userId: 1 }, unique: true }, { key: { day: 1, state: 1 } }],
  digestruns: [{ key: { day: 1, kind: 1 }, unique: true }],
};

/** Creates every index above; answers the index names per collection. */
export async function createDigestIndexes(db: mongo.Db): Promise<Record<string, string[]>> {
  // Each collection is named where it is used, so the source-level guards can read the name.
  const create = (collection: mongo.Collection, name: keyof typeof DIGEST_INDEXES) =>
    collection.createIndexes([...DIGEST_INDEXES[name]]);
  return {
    digestdeliveries: await create(db.collection('digestdeliveries'), 'digestdeliveries'),
    digestruns: await create(db.collection('digestruns'), 'digestruns'),
  };
}

export const digestIndexes: Migration = {
  id: '0022-digest-indexes',
  description: 'digestdeliveries and digestruns indexes (SPEC-008)',
  async up(db) {
    const created = await createDigestIndexes(db);
    // Index names only: no document content reaches the log (SC-15).
    new Logger('Migrations').log(`0022-digest-indexes ${JSON.stringify(created)}`);
  },
};
