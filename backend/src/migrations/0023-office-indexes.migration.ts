// SPEC-011 (#11), AR-27 / AR-29: the indexes of the offices and their memberships, built by the
// deploy's migration step (DV-34) instead of relying on Mongoose's autoIndex:
//
//   offices           { subscriptionRef: 1 } unique: one payment makes one office (BR-011-02)
//   officeMemberships { userId: 1 }: every membership of an account
//   officeMemberships { userId: 1 } unique while active: one office at a time (BR-011-04)
//   officeMemberships { ownerType, ownerId } unique while active with the role owner: never two
//                     owners (BR-011-39)
//   officeMemberships { ownerType, ownerId, userId } unique while there is an account: one row per
//                     person and office
//   officeMemberships { ownerType, ownerId, code } unique: a code names one person (BR-011-07)
//
// Expand only (AR-28): two new collections and their indexes; no document is read or written and
// the previous release runs on the result. A rollback is the previous image (AR-29): the indexes may
// stay.
//
// The specs are the ones the schemas declare (offices/schemas/office-indexes.spec.ts and
// access/relationships/schemas/office-membership-indexes.spec.ts fail on any drift). Idempotent
// (AR-29): createIndexes of an existing index is a no-op, and it creates a missing collection. The
// collections are named here, not reached through the schemas.
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import type { Migration } from './migration.js';

export const OFFICE_INDEXES: Readonly<
  Record<'offices' | 'officeMemberships', readonly mongo.IndexDescription[]>
> = {
  offices: [{ key: { subscriptionRef: 1 }, unique: true }],
  officeMemberships: [
    { key: { userId: 1 } },
    {
      key: { userId: 1 },
      name: 'one_active_membership_per_account',
      unique: true,
      partialFilterExpression: { status: 'active' },
    },
    {
      key: { ownerType: 1, ownerId: 1 },
      name: 'one_active_owner_per_office',
      unique: true,
      partialFilterExpression: { status: 'active', role: 'owner' },
    },
    {
      key: { ownerType: 1, ownerId: 1, userId: 1 },
      unique: true,
      partialFilterExpression: { userId: { $type: 'objectId' } },
    },
    { key: { ownerType: 1, ownerId: 1, code: 1 }, unique: true },
  ],
};

/** Creates every index above; answers the index names per collection. */
export async function createOfficeIndexes(db: mongo.Db): Promise<Record<string, string[]>> {
  // Each collection is named where it is used, so the source-level guards can read the name.
  const create = (collection: mongo.Collection, name: keyof typeof OFFICE_INDEXES) =>
    collection.createIndexes([...OFFICE_INDEXES[name]]);
  return {
    offices: await create(db.collection('offices'), 'offices'),
    officeMemberships: await create(db.collection('officeMemberships'), 'officeMemberships'),
  };
}

export const officeIndexes: Migration = {
  id: '0023-office-indexes',
  description: 'offices and officeMemberships indexes (SPEC-011)',
  async up(db) {
    const created = await createOfficeIndexes(db);
    // Index names only: no document content reaches the log (SC-15).
    new Logger('Migrations').log(`0023-office-indexes ${JSON.stringify(created)}`);
  },
};
