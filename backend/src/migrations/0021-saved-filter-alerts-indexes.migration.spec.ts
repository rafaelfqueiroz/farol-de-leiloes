// SPEC-008 (#8) BR-008-14, BR-008-15, AR-29: 0021-saved-filter-alerts-indexes against a recording
// fake of the driver (TS-04: the expectations are the exact index specs). That they equal the
// schema's is saved-filters/schemas/saved-filter-alert-indexes.spec.ts; the run against MongoDB is
// test/integration/saved-filter-alerts-indexes-migration.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import {
  createSavedFilterAlertsIndexes,
  savedFilterAlertsIndexes,
} from './0021-saved-filter-alerts-indexes.migration.js';

function fakeDb() {
  const createIndexes = vi.fn((indexes: mongo.IndexDescription[]) =>
    Promise.resolve(indexes.map((index) => Object.keys(index.key).join('_'))),
  );
  const collection = vi.fn().mockReturnValue({ createIndexes });
  return { db: { collection } as unknown as mongo.Db, collection, createIndexes };
}

describe('createSavedFilterAlertsIndexes', () => {
  it('creates the unique savedFilterId and the userId indexes on savedfilteralerts', async () => {
    const { db, collection, createIndexes } = fakeDb();

    await expect(createSavedFilterAlertsIndexes(db)).resolves.toEqual({
      savedfilteralerts: ['savedFilterId', 'userId'],
    });

    expect(collection.mock.calls).toEqual([['savedfilteralerts']]);
    expect(createIndexes).toHaveBeenCalledWith([
      { key: { savedFilterId: 1 }, unique: true },
      { key: { userId: 1 } },
    ]);
  });

  it('fails the run when the driver refuses an index (the deploy stops, DV-34)', async () => {
    const { db, createIndexes } = fakeDb();
    createIndexes.mockRejectedValueOnce(new Error('IndexOptionsConflict'));

    await expect(createSavedFilterAlertsIndexes(db)).rejects.toThrow('IndexOptionsConflict');
  });

  it('is a registered, forward-only migration that logs index names only', async () => {
    const { db } = fakeDb();

    expect(savedFilterAlertsIndexes.id).toBe('0021-saved-filter-alerts-indexes');
    expect(savedFilterAlertsIndexes.contract).toBeUndefined();
    await expect(savedFilterAlertsIndexes.up(db)).resolves.toBeUndefined();
  });
});
