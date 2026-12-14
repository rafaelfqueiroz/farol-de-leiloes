// SPEC-007 (#7) AR-28 contract, AR-15, AR-29: 0019-spec-007-contract against a real MongoDB, on a
// database no Mongoose model has touched. 0017 and 0018 run first (their indexes), then the shapes a
// previous release could leave are seeded beside rows of the expand release, with the old indexes
// the schemas declared: a reminder without a state, one whose state disagrees with its legacy
// status, one without sendAt, one whose legacy time was moved, one identical to a scheduled one,
// one whose status is unknown; a saved filter without its key and place, under the exact-name index.
// The contract reconciles them, removes the legacy fields and indexes, swaps the unique index and
// is a no-op the second time.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, type Connection, type mongo, Types } from 'mongoose';
import { savedFilterNames } from '../../src/migrations/0016-saved-filter-names.migration.js';
import { remindersModel } from '../../src/migrations/0017-reminders-model.migration.js';
import { remindersUniqueSending } from '../../src/migrations/0018-reminders-unique-sending.migration.js';
import {
  CONTRACTED_UNIQUE_REMINDER_INDEX,
  spec007Contract,
  TEMPORARY_UNIQUE_REMINDER_INDEX,
} from '../../src/migrations/0019-spec-007-contract.migration.js';
import { useTestDatabase } from '../support/test-database.js';

describe('0019-spec-007-contract (integration)', () => {
  const testDb = useTestDatabase();
  let connection: Connection;
  let db: mongo.Db;
  const USER = new Types.ObjectId();
  const OTHER = new Types.ObjectId();
  const AUCTION = new Types.ObjectId();
  const GONE = new Types.ObjectId();
  const at = (iso: string) => new Date(iso);
  // The 2nd round is 2099-02-08 13:00Z; one day (1440 min) before it is 2099-02-07 13:00Z.
  const FIRST = at('2099-02-01T13:00:00.000Z');
  const DATE_AT = at('2099-02-08T13:00:00.000Z');
  const SEND_AT = at('2099-02-07T13:00:00.000Z');
  const UPDATED = at('2099-01-15T10:00:00.000Z');
  const id = (n: string) => new Types.ObjectId(n.padStart(24, '0'));
  const created = (minute: number) =>
    at(`2098-12-01T12:${String(minute).padStart(2, '0')}:00.000Z`);
  const byId = (n: string) => db.collection('reminders').findOne({ _id: id(n) });
  const LEGACY = ['status', 'scheduledAt', 'channel'];

  /** A reminder the expand release wrote: new and legacy fields in sync. */
  const expanded = (n: string, overrides: Record<string, unknown>) => ({
    _id: id(n),
    userId: USER,
    auction: AUCTION,
    auctionCode: 'A1',
    roundLabel: '2º Leilão',
    dateAt: DATE_AT,
    leadMinutes: 1440,
    sendAt: SEND_AT,
    state: 'SCHEDULED',
    cancelReason: null,
    sentAt: null,
    attempts: 0,
    scheduledAt: SEND_AT,
    status: 'PENDING',
    channel: 'EMAIL',
    createdAt: created(1),
    updatedAt: UPDATED,
    ...overrides,
  });
  /** A reminder the previous release wrote after 0017: the legacy fields only. */
  const previous = (n: string, overrides: Record<string, unknown>) => ({
    _id: id(n),
    userId: USER,
    auction: AUCTION,
    channel: 'SMS',
    scheduledAt: SEND_AT,
    status: 'PENDING',
    createdAt: created(10),
    updatedAt: UPDATED,
    ...overrides,
  });

  beforeAll(async () => {
    connection = await createConnection(testDb.uri).asPromise();
    if (!connection.db) throw new Error('connection has no db');
    db = connection.db;
    await db.collection('auctions').insertOne({
      _id: AUCTION,
      code: 'A1',
      rounds: [
        { label: '1º Leilão', date: FIRST },
        { label: '2º Leilão', date: DATE_AT },
      ],
    });
    // The expand-era indexes (0016, 0017, 0018), then the old ones the schemas declared.
    await db.collection('savedfilters').createIndex({ userId: 1, name: 1 }, { unique: true });
    await savedFilterNames.up(db);
    await remindersModel.up(db);
    await remindersUniqueSending.up(db);
    await db
      .collection('reminders')
      .createIndexes([{ key: { scheduledAt: 1, status: 1 } }, { key: { scheduledAt: 1 } }]);

    await db.collection('reminders').insertMany([
      // the expand release's own, in agreement: only the legacy fields go
      expanded('1', { createdAt: created(0) }),
      // the previous scheduler marked it SENT; the previous closure cancelled a SENDING one
      expanded('2', { auctionCode: 'A2', status: 'SENT' }),
      expanded('3', { auctionCode: 'A3', state: 'SENDING', status: 'CANCELLED', claimToken: 't' }),
      // the previous PATCH moved the time to 2099-02-08 10:30Z: 150 minutes before the date
      expanded('4', { auctionCode: 'A4', scheduledAt: at('2099-02-08T10:30:00.000Z') }),
      // a fixed-time one written without sendAt
      expanded('5', {
        auctionCode: 'A5',
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt: undefined,
      }),
      // the previous release's create: no state at all, resolved to the 2nd round
      previous('6', { userId: OTHER }),
      // identical to '1' once resolved: '1' keeps its place, this one becomes fixed-time
      previous('7', {}),
      // its auction is gone: fixed-time, never cancelled
      previous('8', { auction: GONE }),
      // a status nobody knows: left as it is, legacy fields kept
      previous('9', { status: 'WEIRD' }),
      // the running release's own send in flight while the migration runs (AR-15, AR-28)
      expanded('a', {
        auctionCode: 'A6',
        state: 'SENDING',
        claimToken: 't',
        leaseUntil: at('2099-12-31T00:00:00.000Z'),
      }),
    ]);
    await db.collection('savedfilters').insertMany([
      // the previous release's: no nameKey, no slot
      { userId: USER, name: ' Casas Natal ', filters: {}, createdAt: created(1) },
    ]);

    await spec007Contract.up(db);
  });

  afterAll(async () => {
    await connection.close();
  });

  it('an agreeing row keeps its fields and loses only the legacy ones', async () => {
    const row = await byId('1');
    expect(row).toMatchObject({ state: 'SCHEDULED', sendAt: SEND_AT, leadMinutes: 1440 });
    for (const field of LEGACY) expect(row).not.toHaveProperty(field);
  });

  it('AR-28: the legacy status wins over a state that disagrees', async () => {
    expect(await byId('2')).toMatchObject({ state: 'SENT', sentAt: UPDATED });
    expect(await byId('3')).toMatchObject({ state: 'CANCELLED' });
  });

  it('a time the previous PATCH moved keeps the round with the lead that lands on it', async () => {
    expect(await byId('4')).toMatchObject({
      state: 'SCHEDULED',
      roundLabel: '2º Leilão',
      dateAt: DATE_AT,
      leadMinutes: 150,
      sendAt: at('2099-02-08T10:30:00.000Z'),
    });
  });

  it('a missing sendAt is the legacy time', async () => {
    expect(await byId('5')).toMatchObject({
      state: 'SCHEDULED',
      roundLabel: null,
      sendAt: SEND_AT,
    });
  });

  it("a previous release's row gets every new field, by 0017's rule", async () => {
    const row = await byId('6');
    expect(row).toMatchObject({
      state: 'SCHEDULED',
      auctionCode: 'A1',
      roundLabel: '2º Leilão',
      dateAt: DATE_AT,
      leadMinutes: 1440,
      sendAt: SEND_AT,
    });
    for (const field of LEGACY) expect(row).not.toHaveProperty(field);
  });

  it('a row identical to a scheduled one becomes fixed-time at its time; an unresolvable one too', async () => {
    expect(await byId('1')).toMatchObject({ roundLabel: '2º Leilão' });
    for (const n of ['7', '8']) {
      expect(await byId(n)).toMatchObject({
        state: 'SCHEDULED',
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt: SEND_AT,
      });
    }
  });

  it('a row with no state and an unknown status is left as it was', async () => {
    const row = await byId('9');
    expect(row).not.toHaveProperty('state');
    expect(row).toMatchObject({ status: 'WEIRD', scheduledAt: SEND_AT, channel: 'SMS' });
  });

  it('every row with a state has a send time and no legacy field, but a live claim', async () => {
    const reminders = db.collection('reminders');
    expect(await reminders.countDocuments({ state: { $exists: true } })).toBe(9);
    expect(
      await reminders.countDocuments({
        state: { $exists: true, $ne: 'SENDING' },
        $or: [
          { sendAt: { $not: { $type: 'date' } } },
          ...LEGACY.map((f) => ({ [f]: { $exists: true } })),
        ],
      }),
    ).toBe(0);
  });

  it('the indexes: the unique one without status, no temporary, no legacy index, the due index kept', async () => {
    const indexes = await db.collection('reminders').indexes();
    const names = indexes.map((index) => index.name);
    expect(
      indexes.find((index) => index.name === CONTRACTED_UNIQUE_REMINDER_INDEX.name)
        ?.partialFilterExpression,
    ).toEqual({ state: { $in: ['SCHEDULED', 'SENDING'] }, roundLabel: { $type: 'string' } });
    expect(names).not.toContain(TEMPORARY_UNIQUE_REMINDER_INDEX.name);
    expect(names).not.toContain('scheduledAt_1_status_1');
    expect(names).not.toContain('scheduledAt_1');
    expect(names).toContain('state_1_sendAt_1');
  });

  it('the server enforces the contracted filter: no status needed to collide, an ended one frees the place', async () => {
    const reminders = db.collection('reminders');
    const same = {
      userId: new Types.ObjectId(),
      auctionCode: 'A9',
      roundLabel: '1º Leilão',
      leadMinutes: 60,
    };
    await reminders.insertOne({ ...same, state: 'SCHEDULED' });
    await expect(reminders.insertOne({ ...same, state: 'SENDING' })).rejects.toMatchObject({
      code: 11000,
    });
    await reminders.insertOne({ ...same, state: 'SENT' });
    await reminders.deleteMany({ auctionCode: 'A9' });
  });

  it('saved filters: every one has its key and place, the exact-name index is gone', async () => {
    const filters = db.collection('savedfilters');
    expect(await filters.findOne({ userId: USER })).toMatchObject({
      name: 'Casas Natal',
      nameKey: 'casas natal',
      slot: 1,
    });
    const names = (await filters.indexes()).map((index) => index.name);
    expect(names).not.toContain('userId_1_name_1');
    expect(names).toEqual(expect.arrayContaining(['userId_1_nameKey_1', 'userId_1_slot_1']));
  });

  it('is idempotent (AR-29): a re-run changes nothing, not even the indexes', async () => {
    const snapshot = async () =>
      JSON.stringify({
        reminders: await db.collection('reminders').find().sort({ _id: 1 }).toArray(),
        filters: await db.collection('savedfilters').find().sort({ _id: 1 }).toArray(),
        reminderIndexes: await db.collection('reminders').indexes(),
        filterIndexes: await db.collection('savedfilters').indexes(),
      });
    const before = await snapshot();

    await spec007Contract.up(db);

    expect(await snapshot()).toBe(before);
  });

  // Last: the previous release's settle writes its legacy fields back (as it would), which a
  // re-run of the migration would then contract; the idempotency check above runs before it.
  it('AR-15, AR-28: a send in flight keeps its legacy fields, so the previous release settles it SENT (never re-claimed, never sent twice)', async () => {
    const reminders = db.collection('reminders');
    expect(await byId('a')).toMatchObject({ state: 'SENDING', status: 'PENDING', claimToken: 't' });

    // exactly the previous release's settle (settleClaimAcrossAccounts of the expand)
    const settled = await reminders.updateOne(
      { _id: id('a'), state: 'SENDING', status: 'PENDING', claimToken: { $eq: 't' } },
      { $set: { state: 'SENT', status: 'SENT', claimToken: null, leaseUntil: null } },
    );

    expect(settled.modifiedCount).toBe(1);
    expect(await byId('a')).toMatchObject({ state: 'SENT' });
  });
});
