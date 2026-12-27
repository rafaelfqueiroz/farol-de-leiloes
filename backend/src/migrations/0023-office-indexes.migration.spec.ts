// SPEC-011 (#11) AR-29: 0023-office-indexes against a recording fake of the driver (TS-04: the
// expectations are the exact index specs). That they equal the schemas' is
// offices/schemas/office-indexes.spec.ts and
// access/relationships/schemas/office-membership-indexes.spec.ts; the run against MongoDB is
// test/integration/office-indexes-migration.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import { createOfficeIndexes, officeIndexes } from './0023-office-indexes.migration.js';
import { MIGRATIONS } from './registry.js';

function fakeDb() {
  const createIndexes = vi.fn((indexes: mongo.IndexDescription[]) =>
    Promise.resolve(indexes.map((index) => index.name ?? Object.keys(index.key).join('_'))),
  );
  const collection = vi.fn().mockReturnValue({ createIndexes });
  return { db: { collection } as unknown as mongo.Db, collection, createIndexes };
}

describe('createOfficeIndexes', () => {
  it('creates the indexes of the two office collections and no other', async () => {
    const { db, collection, createIndexes } = fakeDb();

    await expect(createOfficeIndexes(db)).resolves.toEqual({
      offices: ['subscriptionRef'],
      officeMemberships: [
        'userId',
        'one_active_membership_per_account',
        'one_active_owner_per_office',
        'ownerType_ownerId_userId',
        'ownerType_ownerId_code',
      ],
    });

    expect(collection.mock.calls).toEqual([['offices'], ['officeMemberships']]);
    expect(createIndexes.mock.calls).toEqual([
      [[{ key: { subscriptionRef: 1 }, unique: true }]],
      [
        [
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
      ],
    ]);
  });

  it('fails the run when the driver refuses an index (the deploy stops, DV-34)', async () => {
    const { db, createIndexes } = fakeDb();
    createIndexes.mockRejectedValueOnce(new Error('IndexOptionsConflict'));

    await expect(createOfficeIndexes(db)).rejects.toThrow('IndexOptionsConflict');
  });

  it('is a registered, additive migration (no contract flag)', async () => {
    const { db } = fakeDb();

    expect(officeIndexes.id).toBe('0023-office-indexes');
    expect(officeIndexes.contract).toBeUndefined();
    expect(MIGRATIONS).toContain(officeIndexes);
    await expect(officeIndexes.up(db)).resolves.toBeUndefined();
  });
});
