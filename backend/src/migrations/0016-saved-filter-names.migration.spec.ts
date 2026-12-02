// SPEC-007 (#7) AR-29: 0016-saved-filter-names. The plan is pure and tested over tables (TS-04);
// the driver calls against a recording fake. Index equality with the schema is
// saved-filters/schemas/saved-filters-indexes.spec.ts; the run against MongoDB is
// test/integration/saved-filter-names-migration.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import {
  backfillSavedFilterNames,
  createSavedFilterNameIndexes,
  planBackfill,
  SAVED_FILTER_NAME_INDEXES,
  savedFilterNames,
} from './0016-saved-filter-names.migration.js';

describe('planBackfill', () => {
  it('gives each filter its key and the lowest free place, oldest first', () => {
    expect(
      planBackfill([
        { _id: 1, name: 'Natal' },
        { _id: 2, name: 'Recife' },
      ]),
    ).toEqual([
      { _id: 1, set: { nameKey: 'natal', slot: 1 }, suffixed: false },
      { _id: 2, set: { nameKey: 'recife', slot: 2 }, suffixed: false },
    ]);
  });

  it('gives a whitespace-only name a default and stores every name trimmed (BR-007-09)', () => {
    const plan = planBackfill([
      { _id: 1, name: '  ' },
      { _id: 2, name: '   ' },
      { _id: 3, name: ' ' },
    ]);

    const names = plan.map((step) => step.set.name);
    expect(names.sort()).toEqual(['Filtro salvo (2)', 'Filtro salvo (3)', 'Filtro salvo']);
    for (const step of plan) {
      expect(step.set.name).toBe(step.set.name?.trim());
      expect(step.set.nameKey).toBe(step.set.name?.toLocaleLowerCase('pt-BR'));
    }
  });

  it('trims the stored name', () => {
    const [step] = planBackfill([{ _id: 1, name: '  Natal  ' }]);

    expect(step?.set).toEqual({ name: 'Natal', nameKey: 'natal', slot: 1 });
  });

  it('keeps the first of a collision and suffixes the later ones (2), (3)', () => {
    const plan = planBackfill([
      { _id: 1, name: 'Natal casas' },
      { _id: 2, name: 'natal casas ' },
      { _id: 3, name: 'NATAL CASAS' },
    ]);

    const byId = (id: number) => plan.find((step) => step._id === id)?.set;
    expect(byId(1)).toEqual({ nameKey: 'natal casas', slot: 1 });
    expect(byId(2)).toEqual({ name: 'natal casas (2)', nameKey: 'natal casas (2)', slot: 2 });
    expect(byId(3)).toEqual({ name: 'NATAL CASAS (3)', nameKey: 'natal casas (3)', slot: 3 });
  });

  it('does not take a suffixed name another filter holds exactly', () => {
    const plan = planBackfill([
      { _id: 1, name: 'Casas' },
      { _id: 2, name: 'casas' },
      { _id: 3, name: 'casas (2)' },
    ]);

    // 3 is "casas (2)" exactly and is not yet keyed: 2 must not land on that exact name
    expect(plan.find((step) => step._id === 2)?.set.name).toBe('casas (3)');
  });

  it('writes the suffixed ones before a trim that lands on their old exact name', () => {
    // 1 "Natal " trims to "Natal", the exact name 2 holds until 2 is renamed
    const plan = planBackfill([
      { _id: 1, name: 'Natal ' },
      { _id: 2, name: 'Natal' },
    ]);

    expect(plan.map((step) => step._id)).toEqual([2, 1]);
    expect(plan.find((step) => step._id === 1)?.set.name).toBe('Natal');
    expect(plan.find((step) => step._id === 2)?.set.name).toBe('Natal (2)');
  });

  it('keeps the places and keys it finds, and fills only what is missing', () => {
    const plan = planBackfill([
      { _id: 1, name: 'A', nameKey: 'a', slot: 2 },
      { _id: 2, name: 'B' },
      { _id: 3, name: 'C', nameKey: 'c' },
    ]);

    expect(plan).toEqual([
      { _id: 2, set: { nameKey: 'b', slot: 1 }, suffixed: false },
      { _id: 3, set: { slot: 3 }, suffixed: false },
    ]);
  });

  it('is empty when nothing is missing (a re-run)', () => {
    expect(planBackfill([{ _id: 1, name: 'A', nameKey: 'a', slot: 1 }])).toEqual([]);
  });

  it('numbers every filter of an account over the limit, none dropped', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ _id: i, name: `F${i}` }));

    expect(planBackfill(rows).map((step) => step.set.slot)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
  });

  it('cuts a 100-character base so the suffixed name stays within 100', () => {
    const long = 'y'.repeat(100);
    const plan = planBackfill([
      { _id: 1, name: long },
      { _id: 2, name: long.toUpperCase() },
    ]);

    const renamed = plan.find((step) => step._id === 2)?.set.name ?? '';
    expect(renamed).toHaveLength(100);
    expect(renamed.endsWith(' (2)')).toBe(true);
  });
});

function fakeDb(rowsByUser: Record<string, unknown[]>) {
  const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
  const createIndexes = vi.fn((indexes: mongo.IndexDescription[]) =>
    Promise.resolve(indexes.map((index) => Object.keys(index.key).join('_'))),
  );
  const distinct = vi.fn().mockResolvedValue(Object.keys(rowsByUser));
  const find = vi.fn((filter: { userId: string }) => ({
    sort: () => ({
      project: () => ({ toArray: () => Promise.resolve(rowsByUser[filter.userId] ?? []) }),
    }),
  }));
  const collection = vi.fn().mockReturnValue({ distinct, find, updateOne, createIndexes });
  return {
    db: { collection } as unknown as mongo.Db,
    collection,
    distinct,
    updateOne,
    createIndexes,
  };
}

describe('backfillSavedFilterNames', () => {
  it('visits only the users that still hold a filter without nameKey or slot', async () => {
    const { db, distinct } = fakeDb({});

    await backfillSavedFilterNames(db);

    expect(distinct).toHaveBeenCalledWith('userId', {
      $or: [{ nameKey: { $exists: false } }, { slot: { $exists: false } }],
    });
  });

  it('writes each missing field only while it is still absent, and counts', async () => {
    const { db, updateOne } = fakeDb({
      u1: [
        { _id: 'a', name: 'Natal' },
        { _id: 'b', name: 'natal' },
        { _id: 'c', name: 'Z', nameKey: 'z' },
      ],
    });

    await expect(backfillSavedFilterNames(db)).resolves.toEqual({
      users: 1,
      filters: 3,
      renamed: 1,
    });

    expect(updateOne.mock.calls).toEqual([
      [
        { _id: 'b', nameKey: { $exists: false }, slot: { $exists: false } },
        { $set: { name: 'natal (2)', nameKey: 'natal (2)', slot: 2 } },
      ],
      [
        { _id: 'a', nameKey: { $exists: false }, slot: { $exists: false } },
        { $set: { nameKey: 'natal', slot: 1 } },
      ],
      [{ _id: 'c', slot: { $exists: false } }, { $set: { slot: 3 } }],
    ]);
  });
});

describe('createSavedFilterNameIndexes', () => {
  it('builds the unique partial nameKey and slot indexes per user', async () => {
    const { db, createIndexes } = fakeDb({});

    await expect(createSavedFilterNameIndexes(db)).resolves.toEqual([
      'userId_nameKey',
      'userId_slot',
    ]);

    expect(createIndexes).toHaveBeenCalledWith([...SAVED_FILTER_NAME_INDEXES]);
    expect(SAVED_FILTER_NAME_INDEXES.map((i) => i.unique)).toEqual([true, true]);
    expect(SAVED_FILTER_NAME_INDEXES.every((i) => i.partialFilterExpression)).toBe(true);
  });
});

describe('savedFilterNames', () => {
  it('has the id its file name gives, backfills then indexes, and logs counts only', async () => {
    const { db, createIndexes, distinct } = fakeDb({});

    expect(savedFilterNames.id).toBe('0016-saved-filter-names');
    await savedFilterNames.up(db);

    expect(distinct).toHaveBeenCalled();
    expect(createIndexes).toHaveBeenCalledOnce();
  });
});
