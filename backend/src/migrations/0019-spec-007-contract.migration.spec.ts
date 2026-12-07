// SPEC-007 (#7) AR-28 contract, AR-15, AR-29: 0019-spec-007-contract. The plans are pure and tested
// over hand-computed values (TS-04); the driver calls against a recording fake. Equality of the
// indexes with the schemas is reminders-indexes.spec.ts and saved-filters-indexes.spec.ts; the run
// against MongoDB is test/integration/spec-007-contract-migration.spec.ts.
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import {
  CONTRACTED_UNIQUE_REMINDER_INDEX,
  contractReminders,
  dropExactNameIndex,
  LEGACY_REMINDER_INDEXES,
  planReconcile,
  prepareSavedFilters,
  reconcileReminders,
  removeLegacyReminderFields,
  SavedFiltersIncompleteError,
  spec007Contract,
  TEMPORARY_UNIQUE_REMINDER_INDEX,
  unchangedSince,
  type ReminderRow,
} from './0019-spec-007-contract.migration.js';

const at = (iso: string) => new Date(iso);
// The round of every example: 2099-02-08 13:00 UTC; a lead of 1440 min (one day) sends at
// 2099-02-07 13:00 UTC.
const DATE_AT = at('2099-02-08T13:00:00.000Z');
const SEND_AT = at('2099-02-07T13:00:00.000Z');
const UPDATED = at('2099-01-10T09:00:00.000Z');

const scheduled = (overrides: Partial<Record<keyof ReminderRow, unknown>> = {}): ReminderRow => ({
  _id: 'r1',
  userId: 'u1',
  state: 'SCHEDULED',
  status: 'PENDING',
  scheduledAt: SEND_AT,
  sendAt: SEND_AT,
  roundLabel: '2º Leilão',
  dateAt: DATE_AT,
  leadMinutes: 1440,
  sentAt: null,
  updatedAt: UPDATED,
  ...overrides,
});

describe('planReconcile: a row with a state', () => {
  it('a row whose new fields say what the legacy ones say needs nothing', () => {
    expect(planReconcile(scheduled(), null)).toEqual({ kind: 'NONE' });
    expect(planReconcile(scheduled({ state: 'SENDING' }), null)).toEqual({ kind: 'NONE' });
    expect(planReconcile(scheduled({ state: 'FAILED', status: 'CANCELLED' }), null)).toEqual({
      kind: 'NONE',
    });
    expect(
      planReconcile(scheduled({ state: 'SENT', status: 'SENT', sentAt: UPDATED }), null),
    ).toEqual({ kind: 'NONE' });
  });

  it('AR-28: the legacy status wins over a state that disagrees (the previous scheduler marked it SENT)', () => {
    // SENT by the previous release: its sending time is approximated by its last update, as 0017.
    expect(planReconcile(scheduled({ status: 'SENT' }), null)).toEqual({
      kind: 'RECONCILE',
      set: { state: 'SENT', sentAt: UPDATED },
      fixedTime: null, // SENT holds no place in the unique index
      stateFromStatus: true,
      sendAtFromScheduledAt: false,
    });
  });

  it('a SENT row that already has its sending time keeps it; with no update time it is null', () => {
    const sentAt = at('2099-02-07T13:01:00.000Z');
    expect(planReconcile(scheduled({ status: 'SENT', sentAt }), null)).toMatchObject({
      kind: 'RECONCILE',
    });
    expect(planReconcile(scheduled({ status: 'SENT', sentAt }), null)).toHaveProperty('set', {
      state: 'SENT',
    });
    expect(planReconcile(scheduled({ status: 'SENT', updatedAt: undefined }), null)).toMatchObject({
      set: { state: 'SENT', sentAt: null },
    });
  });

  it('the previous closure cancelled a SENDING one: CANCELLED', () => {
    expect(planReconcile(scheduled({ state: 'SENDING', status: 'CANCELLED' }), null)).toEqual({
      kind: 'RECONCILE',
      set: { state: 'CANCELLED' },
      fixedTime: null,
      stateFromStatus: true,
      sendAtFromScheduledAt: false,
    });
  });

  it('a PENDING status under an ended state reads SCHEDULED, as stateOfStored did', () => {
    expect(planReconcile(scheduled({ state: 'CANCELLED' }), null)).toMatchObject({
      set: { state: 'SCHEDULED' },
      // it now holds a place: if an identical one holds it, it becomes fixed-time at its time
      fixedTime: {
        state: 'SCHEDULED',
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt: SEND_AT,
      },
    });
  });

  it('with no legacy time left on the row, the fallback keeps the stored send time', () => {
    expect(
      planReconcile(scheduled({ state: 'CANCELLED', scheduledAt: undefined }), null),
    ).toMatchObject({
      set: { state: 'SCHEDULED' },
      fixedTime: { state: 'SCHEDULED', roundLabel: null, sendAt: SEND_AT },
    });
  });

  it('a status it does not know, or none, leaves the state alone', () => {
    expect(planReconcile(scheduled({ status: 'WEIRD' }), null)).toEqual({ kind: 'NONE' });
    expect(planReconcile(scheduled({ status: undefined }), null)).toEqual({ kind: 'NONE' });
  });

  it('a missing sendAt takes the legacy scheduledAt (a fixed-time one keeps no round)', () => {
    const fixed = { roundLabel: null, dateAt: null, leadMinutes: null };
    expect(planReconcile(scheduled({ ...fixed, sendAt: undefined }), null)).toEqual({
      kind: 'RECONCILE',
      set: { sendAt: SEND_AT },
      fixedTime: null, // no round: outside the unique index already
      stateFromStatus: false,
      sendAtFromScheduledAt: true,
    });
  });

  it('a time the previous PATCH moved keeps the round: the lead time that lands on it', () => {
    // 13:00 - 10:30 = 150 minutes, so sendAt = 13:00 - 150 min = 10:30.
    const moved = at('2099-02-08T10:30:00.000Z');
    expect(planReconcile(scheduled({ scheduledAt: moved }), null)).toEqual({
      kind: 'RECONCILE',
      set: { leadMinutes: 150, sendAt: moved },
      fixedTime: { leadMinutes: null, sendAt: moved, roundLabel: null, dateAt: null },
      stateFromStatus: false,
      sendAtFromScheduledAt: true,
    });
  });

  it('a time with seconds: whole minutes, rounded down, as 0017 (sent at most a minute later)', () => {
    // 13:00:00 - 10:30:30 = 149.5 minutes -> 149; sendAt = 13:00 - 149 min = 10:31:00.
    expect(
      planReconcile(scheduled({ scheduledAt: at('2099-02-08T10:30:30.000Z') }), null),
    ).toMatchObject({ set: { leadMinutes: 149, sendAt: at('2099-02-08T10:31:00.000Z') } });
  });

  it('a sendAt that 0017 rounded the same way as its scheduledAt is already reconciled', () => {
    // scheduledAt 2099-02-07 12:59:30 -> lead floor(1440.5) = 1440 -> sendAt 13:00, as stored.
    expect(planReconcile(scheduled({ scheduledAt: at('2099-02-07T12:59:30.000Z') }), null)).toEqual(
      { kind: 'NONE' },
    );
  });

  it('a time after the round date, or beyond the longest lead, makes it fixed-time at that time', () => {
    const after = at('2099-02-08T14:00:00.000Z');
    expect(planReconcile(scheduled({ scheduledAt: after }), null)).toEqual({
      kind: 'RECONCILE',
      set: { roundLabel: null, dateAt: null, leadMinutes: null, sendAt: after },
      fixedTime: null,
      stateFromStatus: false,
      sendAtFromScheduledAt: true,
    });
    // half a minute after the date: -0.5 minutes, rounded down to -1, no lead lands on it
    expect(
      planReconcile(scheduled({ scheduledAt: at('2099-02-08T13:00:30.000Z') }), null),
    ).toMatchObject({ set: { roundLabel: null, leadMinutes: null } });
    // 366 days before 2099-02-08 13:00 is 2098-02-07 13:00 (2098 is not a leap year): a lead of
    // 527040 minutes, the longest; one minute earlier is 527041, too long.
    expect(
      planReconcile(scheduled({ scheduledAt: at('2098-02-07T13:00:00.000Z') }), null),
    ).toMatchObject({ set: { leadMinutes: 527040 } });
    expect(
      planReconcile(scheduled({ scheduledAt: at('2098-02-07T12:59:00.000Z') }), null),
    ).toMatchObject({ set: { roundLabel: null, leadMinutes: null } });
  });

  it('a disagreeing status and a moved time are reconciled together', () => {
    const moved = at('2099-02-08T10:30:00.000Z');
    expect(planReconcile(scheduled({ status: 'CANCELLED', scheduledAt: moved }), null)).toEqual({
      kind: 'RECONCILE',
      set: { state: 'CANCELLED', leadMinutes: 150, sendAt: moved },
      fixedTime: null,
      stateFromStatus: true,
      sendAtFromScheduledAt: true,
    });
  });
});

describe('planReconcile: a row the previous release wrote after 0017 (no state)', () => {
  const legacy = (overrides: Partial<Record<keyof ReminderRow, unknown>> = {}): ReminderRow => ({
    _id: 'r9',
    userId: 'u1',
    auction: 'a1',
    status: 'PENDING',
    scheduledAt: SEND_AT,
    updatedAt: UPDATED,
    ...overrides,
  });
  const auction = {
    code: 'A1',
    rounds: [
      { label: '1º Leilão', date: at('2099-02-01T13:00:00.000Z') },
      { label: '2º Leilão', date: DATE_AT },
    ],
  };

  it('gets what 0017 gives: the earliest round at or after its time, the lead, the send time, no channel', () => {
    // The 1st round (02-01) is before 02-07 13:00; the 2nd (02-08 13:00) is the earliest after:
    // 1440 minutes.
    expect(planReconcile(legacy(), auction)).toEqual({
      kind: 'BACKFILL',
      set: {
        state: 'SCHEDULED',
        auctionCode: 'A1',
        roundLabel: '2º Leilão',
        dateAt: DATE_AT,
        leadMinutes: 1440,
        sendAt: SEND_AT,
      },
      fixedTime: {
        state: 'SCHEDULED',
        auctionCode: 'A1',
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt: SEND_AT,
      },
      stateFromStatus: true,
      sendAtFromScheduledAt: true,
    });
  });

  it('with its auction gone, a fixed-time reminder at its own time, never cancelled', () => {
    expect(planReconcile(legacy(), null)).toEqual({
      kind: 'BACKFILL',
      set: {
        state: 'SCHEDULED',
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt: SEND_AT,
      },
      fixedTime: null,
      stateFromStatus: true,
      sendAtFromScheduledAt: true,
    });
  });

  it('a SENT one is SENT, sent at its last update', () => {
    expect(planReconcile(legacy({ status: 'SENT' }), auction)).toMatchObject({
      kind: 'BACKFILL',
      set: { state: 'SENT', sentAt: UPDATED, roundLabel: '2º Leilão' },
      fixedTime: null,
    });
  });

  it('a status it does not know is left as it is (counted, legacy fields kept)', () => {
    expect(planReconcile(legacy({ status: 'WEIRD' }), auction)).toEqual({ kind: 'UNRESOLVED' });
    expect(planReconcile(legacy({ scheduledAt: undefined }), auction)).toEqual({
      kind: 'UNRESOLVED',
    });
  });
});

describe('unchangedSince', () => {
  it('AR-29: a stored null state is pinned as null, never as missing (which would match nothing)', () => {
    expect(unchangedSince(scheduled({ state: null })).state).toEqual({ $eq: null });
    expect(unchangedSince(scheduled({ state: undefined })).state).toEqual({ $eq: null });
  });

  it('pins everything the plan read, a missing field as missing-or-null', () => {
    expect(unchangedSince(scheduled())).toEqual({
      _id: 'r1',
      state: { $eq: 'SCHEDULED' },
      status: { $eq: 'PENDING' },
      scheduledAt: { $eq: SEND_AT },
      sendAt: { $eq: SEND_AT },
      roundLabel: { $eq: '2º Leilão' },
      dateAt: { $eq: DATE_AT },
      leadMinutes: { $eq: 1440 },
    });
    expect(unchangedSince({ _id: 'r9', status: 'PENDING', scheduledAt: SEND_AT })).toEqual({
      _id: 'r9',
      state: { $eq: null },
      status: { $eq: 'PENDING' },
      scheduledAt: { $eq: SEND_AT },
      sendAt: { $eq: null },
      roundLabel: { $eq: null },
      dateAt: { $eq: null },
      leadMinutes: { $eq: null },
    });
  });
});

function fakeDb(options: {
  rows?: ReminderRow[];
  auctions?: Record<string, unknown>;
  updateOne?: Array<{ modifiedCount: number } | Error>;
  indexes?: Record<string, Array<Record<string, unknown>>>;
  missingFilters?: number;
  createIndexesError?: Error;
}) {
  const find = vi.fn();
  const sort = vi.fn();
  const cursor = {
    sort: sort.mockReturnThis(),
    allowDiskUse: vi.fn().mockReturnThis(),
    batchSize: vi.fn().mockReturnThis(),
    async *[Symbol.asyncIterator]() {
      for (const row of options.rows ?? []) yield row;
    },
  };
  find.mockReturnValue(cursor);
  const findOne = vi.fn((filter: { _id: string }) =>
    Promise.resolve(options.auctions?.[filter._id] ?? null),
  );
  const updateOne = vi.fn();
  for (const answer of options.updateOne ?? []) {
    if (answer instanceof Error) updateOne.mockRejectedValueOnce(answer);
    else updateOne.mockResolvedValueOnce(answer);
  }
  updateOne.mockResolvedValue({ modifiedCount: 1 });
  const updateMany = vi.fn().mockResolvedValue({ modifiedCount: 7 });
  const calls: string[] = [];
  const collections = new Map<string, unknown>();
  const collection = vi.fn((name: string) => {
    if (!collections.has(name)) {
      collections.set(name, {
        find,
        findOne,
        updateOne,
        updateMany: vi.fn((...args: unknown[]) => {
          calls.push(`${name}.updateMany`);
          return updateMany(...args);
        }),
        distinct: vi.fn().mockResolvedValue([]),
        countDocuments: vi.fn().mockResolvedValue(options.missingFilters ?? 0),
        indexes: vi.fn().mockResolvedValue(options.indexes?.[name] ?? []),
        createIndexes: vi.fn((specs: Array<{ name: string }>) => {
          calls.push(`${name}.create ${specs[0]?.name}`);
          if (options.createIndexesError) return Promise.reject(options.createIndexesError);
          return Promise.resolve([specs[0]?.name]);
        }),
        dropIndex: vi.fn((indexName: string) => {
          calls.push(`${name}.drop ${indexName}`);
          return Promise.resolve(undefined);
        }),
      });
    }
    return collections.get(name);
  });
  return {
    db: { collection } as unknown as mongo.Db,
    find,
    sort,
    findOne,
    updateOne,
    updateMany,
    calls,
  };
}

const duplicate = () =>
  Object.assign(new Error('E11000 dup key: { userId: "u1", auctionCode: "A1" }'), { code: 11000 });

describe('reconcileReminders', () => {
  it('visits the rows without a state or with a legacy field, oldest first (the older keeps its place)', async () => {
    const { db, find, sort } = fakeDb({});
    await reconcileReminders(db);
    expect(find).toHaveBeenCalledWith({
      $or: [
        { state: { $exists: false } },
        { status: { $exists: true } },
        { scheduledAt: { $exists: true } },
        { channel: { $exists: true } },
      ],
    });
    expect(sort).toHaveBeenCalledWith({ createdAt: 1, _id: 1 });
  });

  it('writes each plan conditional on what was read, and counts what it changed', async () => {
    const rows = [
      scheduled({ _id: 'a' }), // nothing to do
      scheduled({ _id: 'b', status: 'SENT' }),
      scheduled({ _id: 'c', sendAt: undefined, roundLabel: null, dateAt: null, leadMinutes: null }),
      { _id: 'd', status: 'WEIRD', scheduledAt: SEND_AT }, // unresolved
      { _id: 'e', userId: 'u1', auction: 'x', status: 'PENDING', scheduledAt: SEND_AT },
    ];
    const { db, updateOne, findOne } = fakeDb({ rows });

    await expect(reconcileReminders(db)).resolves.toEqual({
      backfilled: 1,
      stateFromStatus: 1,
      sendAtFromScheduledAt: 1,
      madeFixedTime: 1, // 'e': its auction is gone, so it has no round
      unresolved: 1,
    });
    expect(updateOne.mock.calls.map((call) => (call[0] as { _id: string })._id)).toEqual([
      'b',
      'c',
      'e',
    ]);
    expect(updateOne.mock.calls[0]).toEqual([
      unchangedSince(rows[1] as ReminderRow),
      { $set: { state: 'SENT', sentAt: UPDATED } },
    ]);
    // the auction is read only for the row without a state
    expect(findOne.mock.calls).toEqual([[{ _id: 'x' }, { projection: { code: 1, rounds: 1 } }]]);
  });

  it('reads one auction once for its rows', async () => {
    const row = (id: string) => ({
      _id: id,
      auction: 'x',
      status: 'PENDING',
      scheduledAt: SEND_AT,
    });
    const { db, findOne } = fakeDb({ rows: [row('1'), row('2')] });
    await reconcileReminders(db);
    expect(findOne).toHaveBeenCalledTimes(1);
  });

  it('a write the unique index refuses makes the reminder fixed-time, never cancelled', async () => {
    const moved = at('2099-02-08T10:30:00.000Z');
    const row = scheduled({ scheduledAt: moved });
    const { db, updateOne } = fakeDb({ rows: [row], updateOne: [duplicate()] });

    await expect(reconcileReminders(db)).resolves.toMatchObject({
      sendAtFromScheduledAt: 1,
      madeFixedTime: 1,
    });
    expect(updateOne.mock.calls[1]).toEqual([
      unchangedSince(row),
      { $set: { leadMinutes: null, sendAt: moved, roundLabel: null, dateAt: null } },
    ]);
  });

  it('SC-15: a refused write with no fixed-time way out is raised without the key values', async () => {
    const { db } = fakeDb({ rows: [scheduled({ status: 'SENT' })], updateOne: [duplicate()] });
    const error = await reconcileReminders(db).catch((caught: unknown) => caught);
    expect((error as Error).message).toBe('E11000 reconciling a reminder');
  });

  it('another write error is raised as it is', async () => {
    const other = Object.assign(new Error('boom'), { code: 13 });
    const { db } = fakeDb({ rows: [scheduled({ status: 'SENT' })], updateOne: [other] });
    await expect(reconcileReminders(db)).rejects.toBe(other);
  });

  it('a write that matched nothing (changed in between) is not counted', async () => {
    const { db } = fakeDb({
      rows: [scheduled({ status: 'SENT' })],
      updateOne: [{ modifiedCount: 0 }],
    });
    await expect(reconcileReminders(db)).resolves.toMatchObject({ stateFromStatus: 0 });
  });
});

describe('removeLegacyReminderFields', () => {
  it('unsets status, scheduledAt and channel on every row that has a state, but a live claim (AR-15, AR-28)', async () => {
    const { db, updateMany } = fakeDb({});
    await expect(removeLegacyReminderFields(db)).resolves.toBe(7);
    expect(updateMany).toHaveBeenCalledWith(
      {
        // a null state is no state (AR-29); a SENDING row may be the running release's own send,
        // whose settle needs `status: PENDING` to mark it SENT (else it is re-claimed and sent twice)
        state: { $exists: true, $nin: [null, 'SENDING'] },
        $or: [
          { status: { $exists: true } },
          { scheduledAt: { $exists: true } },
          { channel: { $exists: true } },
        ],
      },
      { $unset: { status: '', scheduledAt: '', channel: '' } },
    );
  });
});

describe('contractReminders', () => {
  const OLD_UNIQUE = {
    name: CONTRACTED_UNIQUE_REMINDER_INDEX.name,
    partialFilterExpression: {
      state: { $in: ['SCHEDULED', 'SENDING'] },
      status: 'PENDING',
      roundLabel: { $type: 'string' },
    },
  };

  it('the unique index has no status in its filter; the temporary differs from it and from the old one', () => {
    expect(CONTRACTED_UNIQUE_REMINDER_INDEX).toEqual({
      key: { userId: 1, auctionCode: 1, roundLabel: 1, leadMinutes: 1 },
      name: 'userId_1_auctionCode_1_roundLabel_1_leadMinutes_1',
      unique: true,
      partialFilterExpression: {
        state: { $in: ['SCHEDULED', 'SENDING'] },
        roundLabel: { $type: 'string' },
      },
    });
    expect(TEMPORARY_UNIQUE_REMINDER_INDEX).toEqual({
      ...CONTRACTED_UNIQUE_REMINDER_INDEX,
      name: 'userId_1_auctionCode_1_roundLabel_1_leadMinutes_1_0019',
      partialFilterExpression: {
        state: { $in: ['SCHEDULED', 'SENDING'] },
        roundLabel: { $gt: '' },
      },
    });
  });

  it('reconciles, swaps the unique index build-first, THEN unsets the legacy fields, then drops the legacy indexes', async () => {
    const { db, calls } = fakeDb({
      indexes: {
        reminders: [
          { name: '_id_' },
          OLD_UNIQUE,
          { name: 'scheduledAt_1_status_1' },
          { name: 'scheduledAt_1' },
        ],
      },
    });
    await expect(contractReminders(db)).resolves.toEqual({
      backfilled: 0,
      stateFromStatus: 0,
      sendAtFromScheduledAt: 0,
      madeFixedTime: 0,
      unresolved: 0,
      indexReplaced: true,
      legacyFieldsRemoved: 7,
      legacyIndexesDropped: 2,
    });
    expect(calls).toEqual([
      `reminders.create ${TEMPORARY_UNIQUE_REMINDER_INDEX.name}`,
      `reminders.drop ${CONTRACTED_UNIQUE_REMINDER_INDEX.name}`,
      `reminders.create ${CONTRACTED_UNIQUE_REMINDER_INDEX.name}`,
      `reminders.drop ${TEMPORARY_UNIQUE_REMINDER_INDEX.name}`,
      'reminders.updateMany',
      ...LEGACY_REMINDER_INDEXES.map((name) => `reminders.drop ${name}`),
    ]);
  });

  it('a legacy index that is not there is not counted', async () => {
    const { db } = fakeDb({ indexes: { reminders: [{ name: 'scheduledAt_1_status_1' }] } });
    await expect(contractReminders(db)).resolves.toMatchObject({ legacyIndexesDropped: 1 });
  });
});

describe('prepareSavedFilters', () => {
  it('answers the backfill counts when every filter has its key and place, dropping nothing', async () => {
    const { db, calls } = fakeDb({ indexes: { savedfilters: [{ name: 'userId_1_name_1' }] } });
    await expect(prepareSavedFilters(db)).resolves.toEqual({ backfilledFilters: 0, renamed: 0 });
    expect(calls).toEqual([]);
  });

  it('stops (the deploy with it) when a filter is still without them, naming a count only (SC-15)', async () => {
    const { db, calls } = fakeDb({
      indexes: { savedfilters: [{ name: 'userId_1_name_1' }] },
      missingFilters: 2,
    });
    const error = await prepareSavedFilters(db).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SavedFiltersIncompleteError);
    expect((error as Error).message).toBe('0019: 2 saved filters still without nameKey or slot');
    expect(calls).toEqual([]); // the index stays
  });
});

describe('dropExactNameIndex', () => {
  it('drops the exact-name index', async () => {
    const { db, calls } = fakeDb({ indexes: { savedfilters: [{ name: 'userId_1_name_1' }] } });
    await expect(dropExactNameIndex(db)).resolves.toBe(true);
    expect(calls).toEqual(['savedfilters.drop userId_1_name_1']);
  });

  it('an index already gone is nothing to drop', async () => {
    const { db } = fakeDb({});
    await expect(dropExactNameIndex(db)).resolves.toBe(false);
  });
});

describe('spec007Contract', () => {
  afterEach(() => vi.restoreAllMocks());

  it('has the id its file name gives and logs counts only (SC-15)', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { db } = fakeDb({ rows: [scheduled({ status: 'SENT' })] });

    await spec007Contract.up(db);

    expect(spec007Contract.id).toBe('0019-spec-007-contract');
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]?.[0]);
    expect(line).toMatch(/^0019-spec-007-contract \{/);
    expect(JSON.parse(line.replace('0019-spec-007-contract ', ''))).toEqual({
      reminders: {
        backfilled: 0,
        stateFromStatus: 1,
        sendAtFromScheduledAt: 0,
        madeFixedTime: 0,
        unresolved: 0,
        indexReplaced: true,
        legacyFieldsRemoved: 7,
        legacyIndexesDropped: 0,
      },
      savedFilters: { backfilledFilters: 0, renamed: 0, exactNameIndexDropped: false },
    });
  });

  // AR-28, DV-34: a failure the migration is designed to stop on must leave the previous release
  // running on data it still reads, so it comes before any reminder is touched.
  it('stops on an incomplete saved filter before touching a reminder', async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { db, calls } = fakeDb({
      rows: [scheduled({ status: 'SENT' })],
      indexes: { reminders: [{ name: LEGACY_REMINDER_INDEXES[0] }] },
      missingFilters: 1,
    });

    await expect(spec007Contract.up(db)).rejects.toBeInstanceOf(SavedFiltersIncompleteError);

    expect(calls.filter((call) => call.startsWith('reminders.'))).toEqual([]);
  });

  // AR-28, DV-34: the other stop by design, a conflict left for the unique index's build, also
  // leaves every legacy field and index in place (the runbook's "changed nothing irreversible").
  it('stops on a failed unique index build before any legacy field or index is removed', async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { db, calls } = fakeDb({
      rows: [scheduled({})],
      indexes: {
        reminders: LEGACY_REMINDER_INDEXES.map((name) => ({ name })),
        savedfilters: [{ name: 'userId_1_name_1' }],
      },
      createIndexesError: duplicate(),
    });

    await expect(spec007Contract.up(db)).rejects.toThrow(/^E11000 building /);

    expect(calls).not.toContain('reminders.updateMany');
    expect(calls.filter((call) => call.includes('.drop '))).toEqual([]);
  });

  it('drops the exact-name index after the reminders are contracted', async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { db, calls } = fakeDb({
      rows: [scheduled({})],
      indexes: { savedfilters: [{ name: 'userId_1_name_1' }] },
    });

    await spec007Contract.up(db);

    expect(calls[calls.length - 1]).toBe('savedfilters.drop userId_1_name_1');
    expect(calls).toContain('reminders.updateMany');
  });
});
