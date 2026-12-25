// SPEC-008 (#8) BR-008-23, AR-29: 0022-digest-indexes against a recording fake of the driver (TS-04:
// the expectations are the exact index specs). That they equal the schemas' is
// notifications/digest/schemas/digest-indexes.spec.ts; the run against MongoDB is
// test/integration/digest-indexes-migration.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import { createDigestIndexes, digestIndexes } from './0022-digest-indexes.migration.js';
import { MIGRATIONS } from './registry.js';

function fakeDb() {
  const createIndexes = vi.fn((indexes: mongo.IndexDescription[]) =>
    Promise.resolve(indexes.map((index) => Object.keys(index.key).join('_'))),
  );
  const collection = vi.fn().mockReturnValue({ createIndexes });
  return { db: { collection } as unknown as mongo.Db, collection, createIndexes };
}

describe('createDigestIndexes', () => {
  it('creates the indexes of the two digest collections and the one of auctions', async () => {
    const { db, collection, createIndexes } = fakeDb();

    await expect(createDigestIndexes(db)).resolves.toEqual({
      digestdeliveries: ['userId', 'day_state'],
      digestruns: ['day_kind'],
      auctions: ['available_listSeenAt'],
    });

    expect(collection.mock.calls).toEqual([['digestdeliveries'], ['digestruns'], ['auctions']]);
    expect(createIndexes.mock.calls).toEqual([
      [[{ key: { userId: 1 }, unique: true }, { key: { day: 1, state: 1 } }]],
      [[{ key: { day: 1, kind: 1 }, unique: true }]],
      [[{ key: { available: 1, listSeenAt: 1 } }]],
    ]);
  });

  it('fails the run when the driver refuses an index (the deploy stops, DV-34)', async () => {
    const { db, createIndexes } = fakeDb();
    createIndexes.mockRejectedValueOnce(new Error('IndexOptionsConflict'));

    await expect(createDigestIndexes(db)).rejects.toThrow('IndexOptionsConflict');
  });

  it('is a registered, additive migration (no contract flag) that logs index names only', async () => {
    const { db } = fakeDb();

    expect(digestIndexes.id).toBe('0022-digest-indexes');
    expect(digestIndexes.contract).toBeUndefined();
    expect(MIGRATIONS[MIGRATIONS.length - 1]).toBe(digestIndexes);
    await expect(digestIndexes.up(db)).resolves.toBeUndefined();
  });
});
