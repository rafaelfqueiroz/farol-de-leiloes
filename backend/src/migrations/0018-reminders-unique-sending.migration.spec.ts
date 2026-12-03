// SPEC-007 (#7) BR-007-16, DL-007-10, AR-15, AR-29: 0018-reminders-unique-sending. The plan is pure
// and tested over tables (TS-04); the driver calls against a recording fake. Equality of the index
// with the schema is reminders/schemas/reminders-indexes.spec.ts; the run against MongoDB is
// test/integration/reminders-unique-sending-migration.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import {
  planConflictGroup,
  remindersUniqueSending,
  removeDuplicateReasons,
  replaceUniqueIndex,
  resolveConflicts,
  temporaryIndex,
  UNIQUE_REMINDER_INDEX,
} from './0018-reminders-unique-sending.migration.js';

const at = (iso: string) => new Date(iso);
const member = (id: string, state: string, createdAt?: Date) => ({ _id: id, state, createdAt });

describe('planConflictGroup', () => {
  it('keeps the oldest SCHEDULED one and demotes the others', () => {
    const losers = planConflictGroup([
      member('b', 'SCHEDULED', at('2027-01-02T00:00:00Z')),
      member('a', 'SCHEDULED', at('2027-01-01T00:00:00Z')),
      member('c', 'SCHEDULED', at('2027-01-03T00:00:00Z')),
    ]);
    expect(losers.map((m) => m._id)).toEqual(['b', 'c']);
  });

  it('prefers the SENDING one even when it is the newest', () => {
    const losers = planConflictGroup([
      member('a', 'SCHEDULED', at('2027-01-01T00:00:00Z')),
      member('b', 'SENDING', at('2027-01-02T00:00:00Z')),
    ]);
    expect(losers.map((m) => m._id)).toEqual(['a']);
  });

  it('breaks a tie of time by _id, and a missing time counts as the oldest', () => {
    const same = at('2027-01-01T00:00:00Z');
    expect(
      planConflictGroup([member('b', 'SCHEDULED', same), member('a', 'SCHEDULED', same)]),
    ).toEqual([member('b', 'SCHEDULED', same)]);
    expect(
      planConflictGroup([member('a', 'SCHEDULED', same), member('z', 'SCHEDULED')]).map(
        (m) => m._id,
      ),
    ).toEqual(['a']);
  });

  it('a group of one demotes nothing', () => {
    expect(planConflictGroup([member('a', 'SCHEDULED')])).toEqual([]);
  });
});

function fakeDb(options: {
  groups?: unknown[];
  modified?: number;
  indexes?: Array<Record<string, unknown>>;
  buildFails?: unknown;
}) {
  const updateMany = vi.fn().mockResolvedValue({ modifiedCount: 3 });
  const updateOne = vi.fn().mockResolvedValue({ modifiedCount: options.modified ?? 1 });
  const aggregate = vi.fn().mockReturnValue({
    async *[Symbol.asyncIterator]() {
      for (const group of options.groups ?? []) yield group;
    },
  });
  const indexes = vi.fn().mockResolvedValue(options.indexes ?? []);
  const dropIndex = vi.fn().mockResolvedValue(undefined);
  const createIndexes = vi.fn().mockResolvedValue(['made']);
  if (options.buildFails) createIndexes.mockRejectedValueOnce(options.buildFails);
  const collection = vi
    .fn()
    .mockReturnValue({ updateMany, updateOne, aggregate, indexes, dropIndex, createIndexes });
  return {
    db: { collection } as unknown as mongo.Db,
    updateMany,
    updateOne,
    aggregate,
    dropIndex,
    createIndexes,
  };
}

describe('removeDuplicateReasons', () => {
  it('unsets the reason on the rows that carry it and counts them', async () => {
    const { db, updateMany } = fakeDb({});
    await expect(removeDuplicateReasons(db)).resolves.toBe(3);
    expect(updateMany).toHaveBeenCalledWith(
      { cancelReason: 'DUPLICATE' },
      { $unset: { cancelReason: '' } },
    );
  });
});

describe('resolveConflicts', () => {
  const group = {
    _id: { userId: 'u1', auctionCode: 'A1', roundLabel: '2º Leilão', leadMinutes: 1440 },
    members: [
      member('r1', 'SCHEDULED', at('2027-01-01T00:00:00Z')),
      member('r2', 'SCHEDULED', at('2027-01-02T00:00:00Z')),
    ],
  };

  it('looks only at what the new unique filter would hold, and finds groups of two or more', async () => {
    const { db, aggregate } = fakeDb({});
    await expect(resolveConflicts(db)).resolves.toEqual({ conflictGroups: 0, madeFixedTime: 0 });
    const pipeline = aggregate.mock.calls[0]?.[0] as Array<Record<string, unknown>>;
    expect(pipeline[0]).toEqual({
      $match: {
        state: { $in: ['SCHEDULED', 'SENDING'] },
        status: 'PENDING',
        roundLabel: { $type: 'string' },
      },
    });
    expect(pipeline[2]).toEqual({ $match: { 'members.1': { $exists: true } } });
  });

  it('makes each loser fixed-time, keeping its send time, written only while it is what was read', async () => {
    const { db, updateOne } = fakeDb({ groups: [group] });

    await expect(resolveConflicts(db)).resolves.toEqual({ conflictGroups: 1, madeFixedTime: 1 });

    expect(updateOne).toHaveBeenCalledOnce();
    expect(updateOne).toHaveBeenCalledWith(
      {
        _id: 'r2',
        state: 'SCHEDULED',
        status: 'PENDING',
        userId: 'u1',
        auctionCode: 'A1',
        roundLabel: '2º Leilão',
        leadMinutes: 1440,
      },
      { $set: { roundLabel: null, dateAt: null, leadMinutes: null } },
    );
  });

  it('does not count a write that changed nothing', async () => {
    const { db } = fakeDb({ groups: [group], modified: 0 });
    await expect(resolveConflicts(db)).resolves.toEqual({ conflictGroups: 1, madeFixedTime: 0 });
  });
});

describe('replaceUniqueIndex', () => {
  const old = {
    name: UNIQUE_REMINDER_INDEX.name,
    partialFilterExpression: {
      state: 'SCHEDULED',
      status: 'PENDING',
      roundLabel: { $type: 'string' },
    },
  };

  it('has the filter on SCHEDULED and SENDING, with the legacy status and a string round', () => {
    expect(UNIQUE_REMINDER_INDEX.unique).toBe(true);
    expect(UNIQUE_REMINDER_INDEX.partialFilterExpression).toEqual({
      state: { $in: ['SCHEDULED', 'SENDING'] },
      status: 'PENDING',
      roundLabel: { $type: 'string' },
    });
  });

  const TEMPORARY = `${UNIQUE_REMINDER_INDEX.name}_0018`;

  it('builds the new index under a temporary name first, then swaps: drop old, create, drop temporary (AR-15)', async () => {
    const { db, dropIndex, createIndexes } = fakeDb({ indexes: [{ name: '_id_' }, old] });
    await expect(replaceUniqueIndex(db)).resolves.toBe(true);
    expect(
      createIndexes.mock.calls.map((call) => (call[0] as Array<{ name: string }>)[0]?.name),
    ).toEqual([TEMPORARY, UNIQUE_REMINDER_INDEX.name]);
    // the same rows, spelled differently: the server refuses equal keys and options under two names
    expect(createIndexes.mock.calls[0]?.[0]).toEqual([temporaryIndex()]);
    expect(temporaryIndex()).toMatchObject({
      name: TEMPORARY,
      unique: true,
      partialFilterExpression: {
        state: { $in: ['SCHEDULED', 'SENDING'] },
        status: 'PENDING',
        roundLabel: { $gt: '' },
      },
    });
    expect(dropIndex.mock.calls.map((call) => call[0])).toEqual([
      UNIQUE_REMINDER_INDEX.name,
      TEMPORARY,
    ]);
    const order = [
      ...createIndexes.mock.invocationCallOrder.slice(0, 1),
      dropIndex.mock.invocationCallOrder[0],
      ...createIndexes.mock.invocationCallOrder.slice(1),
      dropIndex.mock.invocationCallOrder[1],
    ];
    expect(order).toEqual([...order].sort((x, y) => (x ?? 0) - (y ?? 0)));
  });

  it('AR-15: a build that fails (a conflict remains) leaves the old index in place', async () => {
    const failure = Object.assign(new Error('E11000'), { code: 11000 });
    const { db, dropIndex } = fakeDb({ indexes: [old], buildFails: failure });
    await expect(replaceUniqueIndex(db)).rejects.toThrow();
    expect(dropIndex).not.toHaveBeenCalledWith(UNIQUE_REMINDER_INDEX.name);
  });

  it('creates it when there is none, without dropping the schema name', async () => {
    const { db, dropIndex, createIndexes } = fakeDb({ indexes: [] });
    await expect(replaceUniqueIndex(db)).resolves.toBe(true);
    expect(dropIndex).not.toHaveBeenCalledWith(UNIQUE_REMINDER_INDEX.name);
    expect(createIndexes).toHaveBeenCalledTimes(2);
  });

  it('a run that died after dropping the old index: only the temporary stands, and it is dropped LAST (AR-15)', async () => {
    const { db, dropIndex, createIndexes } = fakeDb({ indexes: [{ name: TEMPORARY }] });

    await expect(replaceUniqueIndex(db)).resolves.toBe(true);

    expect(
      createIndexes.mock.calls.map((call) => (call[0] as Array<{ name: string }>)[0]?.name),
    ).toEqual([UNIQUE_REMINDER_INDEX.name]);
    expect(dropIndex.mock.calls).toEqual([[TEMPORARY]]);
    expect(dropIndex.mock.invocationCallOrder[0]).toBeGreaterThan(
      createIndexes.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('the old index and a temporary left over: the temporary is kept as the guard, the old one dropped, then the index built and the temporary dropped', async () => {
    const { db, dropIndex, createIndexes } = fakeDb({ indexes: [old, { name: TEMPORARY }] });

    await expect(replaceUniqueIndex(db)).resolves.toBe(true);

    expect(
      createIndexes.mock.calls.map((call) => (call[0] as Array<{ name: string }>)[0]?.name),
    ).toEqual([UNIQUE_REMINDER_INDEX.name]);
    expect(dropIndex.mock.calls.map((call) => call[0])).toEqual([
      UNIQUE_REMINDER_INDEX.name,
      TEMPORARY,
    ]);
  });

  it('leaves an index that already has the new filter alone (idempotent)', async () => {
    const current = {
      name: UNIQUE_REMINDER_INDEX.name,
      partialFilterExpression: UNIQUE_REMINDER_INDEX.partialFilterExpression,
    };
    const { db, dropIndex, createIndexes } = fakeDb({ indexes: [current] });
    await expect(replaceUniqueIndex(db)).resolves.toBe(false);
    expect(dropIndex).not.toHaveBeenCalled();
    expect(createIndexes).not.toHaveBeenCalled();
  });

  it('an index that is done but a temporary one left over: only the temporary is dropped', async () => {
    const current = {
      name: UNIQUE_REMINDER_INDEX.name,
      partialFilterExpression: UNIQUE_REMINDER_INDEX.partialFilterExpression,
    };
    const { db, dropIndex, createIndexes } = fakeDb({ indexes: [current, { name: TEMPORARY }] });
    await expect(replaceUniqueIndex(db)).resolves.toBe(false);
    expect(dropIndex.mock.calls).toEqual([[TEMPORARY]]);
    expect(createIndexes).not.toHaveBeenCalled();
  });
});

describe('remindersUniqueSending', () => {
  it('has the id its file name gives and runs the three steps', async () => {
    const { db, updateMany, aggregate, createIndexes } = fakeDb({});

    expect(remindersUniqueSending.id).toBe('0018-reminders-unique-sending');
    await remindersUniqueSending.up(db);

    expect(updateMany).toHaveBeenCalledOnce();
    expect(aggregate).toHaveBeenCalledOnce();
    expect(createIndexes).toHaveBeenCalledTimes(2); // the temporary, then the index itself
  });

  it('AR-28: the DUPLICATE reason is removed last, after the index, so the previous release cannot write it back', async () => {
    const { db, updateMany, aggregate, createIndexes } = fakeDb({});

    await remindersUniqueSending.up(db);

    const calls = createIndexes.mock.invocationCallOrder;
    const last = calls[calls.length - 1] ?? 0;
    expect(aggregate.mock.invocationCallOrder[0]).toBeLessThan(
      createIndexes.mock.invocationCallOrder[0] ?? 0,
    );
    expect(updateMany.mock.invocationCallOrder[0]).toBeGreaterThan(last);
  });

  it('SC-15: a failed build is raised naming the index only, never the key values of the conflict', async () => {
    const failure = new Error(
      "E11000 duplicate key error collection: db.reminders index: x dup key: { userId: ObjectId('000000000000000000000001') }",
    );
    const { db } = fakeDb({ buildFails: failure });

    const raised = await remindersUniqueSending.up(db).then(
      () => null,
      (error: Error) => error,
    );

    expect(raised?.message).toContain('E11000 building');
    expect(raised?.message).toContain(UNIQUE_REMINDER_INDEX.name);
    expect(raised?.message).not.toContain('dup key');
    expect(raised?.message).not.toContain('000000000000000000000001');
  });

  it('a build error that is not a duplicate key is raised as it is', async () => {
    const failure = new Error('network');
    const { db } = fakeDb({ buildFails: failure });
    await expect(remindersUniqueSending.up(db)).rejects.toBe(failure);
  });
});
