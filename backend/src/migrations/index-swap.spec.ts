// AR-15 / AR-29 / SC-15: the index swap and drop of migrations (index-swap.ts), against a recording
// fake collection. The run against MongoDB is test/integration/spec-007-contract-migration.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import {
  buildIndex,
  dropIndexIfPresent,
  indexesOf,
  replaceIndexBuildFirst,
  type NamedIndex,
} from './index-swap.js';

const INDEX: NamedIndex = {
  key: { a: 1, b: 1 },
  name: 'a_1_b_1',
  unique: true,
  partialFilterExpression: { state: { $in: ['X', 'Y'] }, b: { $type: 'string' } },
};
const TEMPORARY: NamedIndex = {
  ...INDEX,
  name: 'a_1_b_1_tmp',
  partialFilterExpression: { state: { $in: ['X', 'Y'] }, b: { $gt: '' } },
};
const OLD = { name: INDEX.name, partialFilterExpression: { state: 'X', b: { $type: 'string' } } };

function fakeCollection(options: { indexes?: unknown; buildFails?: unknown } = {}) {
  const indexes = vi.fn();
  if (options.indexes instanceof Error) indexes.mockRejectedValue(options.indexes);
  else indexes.mockResolvedValue(options.indexes ?? []);
  const dropIndex = vi.fn().mockResolvedValue(undefined);
  const createIndexes = vi.fn().mockResolvedValue(['made']);
  if (options.buildFails) createIndexes.mockRejectedValueOnce(options.buildFails);
  return {
    collection: { indexes, dropIndex, createIndexes } as unknown as mongo.Collection,
    dropIndex,
    createIndexes,
  };
}
const built = (createIndexes: ReturnType<typeof vi.fn>) =>
  createIndexes.mock.calls.map((call) => (call[0] as NamedIndex[])[0]?.name);

describe('indexesOf', () => {
  it('a collection that does not exist yet has no indexes', async () => {
    const missing = Object.assign(new Error('ns does not exist'), {
      code: 26,
      codeName: 'NamespaceNotFound',
    });
    await expect(indexesOf(fakeCollection({ indexes: missing }).collection)).resolves.toEqual([]);
    // the name alone says it too (a driver that gives no code)
    const named = Object.assign(new Error('ns does not exist'), { codeName: 'NamespaceNotFound' });
    await expect(indexesOf(fakeCollection({ indexes: named }).collection)).resolves.toEqual([]);
  });

  it('any other error is raised as it is', async () => {
    const other = Object.assign(new Error('boom'), { code: 13 });
    await expect(indexesOf(fakeCollection({ indexes: other }).collection)).rejects.toBe(other);
  });
});

describe('buildIndex', () => {
  it('SC-15: a duplicate-key failure is raised naming the index only, never the key values', async () => {
    const failure = Object.assign(new Error('E11000 dup key: { a: "user-42", b: "secret" }'), {
      code: 11000,
    });
    const { collection } = fakeCollection({ buildFails: failure });
    const error = await buildIndex(collection, INDEX).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('E11000 building a_1_b_1');
  });

  it('a message that says E11000 without the code is a duplicate too', async () => {
    const { collection } = fakeCollection({ buildFails: new Error('E11000 duplicate key') });
    await expect(buildIndex(collection, INDEX)).rejects.toThrow(/^E11000 building a_1_b_1$/);
  });

  it('another build error is raised as it is', async () => {
    const other = Object.assign(new Error('IndexOptionsConflict'), { code: 85 });
    const { collection } = fakeCollection({ buildFails: other });
    await expect(buildIndex(collection, INDEX)).rejects.toBe(other);
  });
});

describe('replaceIndexBuildFirst', () => {
  it('builds the temporary first, then drops the old, builds the index, drops the temporary LAST (AR-15)', async () => {
    const { collection, dropIndex, createIndexes } = fakeCollection({
      indexes: [{ name: '_id_' }, OLD],
    });

    await expect(replaceIndexBuildFirst(collection, INDEX, TEMPORARY)).resolves.toBe(true);

    expect(createIndexes.mock.calls).toEqual([[[TEMPORARY]], [[INDEX]]]);
    expect(dropIndex.mock.calls).toEqual([[INDEX.name], [TEMPORARY.name]]);
    const order = [
      createIndexes.mock.invocationCallOrder[0],
      dropIndex.mock.invocationCallOrder[0],
      createIndexes.mock.invocationCallOrder[1],
      dropIndex.mock.invocationCallOrder[1],
    ];
    expect(order).toEqual([...order].sort((x, y) => (x ?? 0) - (y ?? 0)));
  });

  it('a temporary build that fails leaves the old index in place and drops nothing', async () => {
    const failure = Object.assign(new Error('E11000'), { code: 11000 });
    const { collection, dropIndex } = fakeCollection({ indexes: [OLD], buildFails: failure });
    await expect(replaceIndexBuildFirst(collection, INDEX, TEMPORARY)).rejects.toThrow(
      'E11000 building a_1_b_1_tmp',
    );
    expect(dropIndex).not.toHaveBeenCalled();
  });

  it('with no index of that name, builds it beside the temporary and drops only the temporary', async () => {
    const { collection, dropIndex, createIndexes } = fakeCollection({ indexes: [] });
    await expect(replaceIndexBuildFirst(collection, INDEX, TEMPORARY)).resolves.toBe(true);
    expect(built(createIndexes)).toEqual([TEMPORARY.name, INDEX.name]);
    expect(dropIndex.mock.calls).toEqual([[TEMPORARY.name]]);
  });

  it('a temporary left by a run that died is reused as the guard, never dropped before the index stands', async () => {
    const { collection, dropIndex, createIndexes } = fakeCollection({
      indexes: [OLD, { name: TEMPORARY.name }],
    });
    await expect(replaceIndexBuildFirst(collection, INDEX, TEMPORARY)).resolves.toBe(true);
    expect(built(createIndexes)).toEqual([INDEX.name]);
    expect(dropIndex.mock.calls).toEqual([[INDEX.name], [TEMPORARY.name]]);
    expect(dropIndex.mock.invocationCallOrder[1]).toBeGreaterThan(
      createIndexes.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('leaves an index that already has the filter alone, dropping only a temporary left over (idempotent)', async () => {
    const done = { name: INDEX.name, partialFilterExpression: INDEX.partialFilterExpression };
    const alone = fakeCollection({ indexes: [done] });
    await expect(replaceIndexBuildFirst(alone.collection, INDEX, TEMPORARY)).resolves.toBe(false);
    expect(alone.createIndexes).not.toHaveBeenCalled();
    expect(alone.dropIndex).not.toHaveBeenCalled();

    const leftover = fakeCollection({ indexes: [done, { name: TEMPORARY.name }] });
    await expect(replaceIndexBuildFirst(leftover.collection, INDEX, TEMPORARY)).resolves.toBe(
      false,
    );
    expect(leftover.createIndexes).not.toHaveBeenCalled();
    expect(leftover.dropIndex.mock.calls).toEqual([[TEMPORARY.name]]);
  });
});

describe('dropIndexIfPresent', () => {
  it('drops the index of that name and says so', async () => {
    const { collection, dropIndex } = fakeCollection({
      indexes: [{ name: 'x_1' }, { name: 'y_1' }],
    });
    await expect(dropIndexIfPresent(collection, 'y_1')).resolves.toBe(true);
    expect(dropIndex.mock.calls).toEqual([['y_1']]);
  });

  it('an index that is not there, or a collection that does not exist, is nothing to drop', async () => {
    const absent = fakeCollection({ indexes: [{ name: 'x_1' }] });
    await expect(dropIndexIfPresent(absent.collection, 'y_1')).resolves.toBe(false);
    expect(absent.dropIndex).not.toHaveBeenCalled();
    const missing = Object.assign(new Error('ns'), { code: 26 });
    await expect(
      dropIndexIfPresent(fakeCollection({ indexes: missing }).collection, 'y_1'),
    ).resolves.toBe(false);
  });
});
