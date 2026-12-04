// SPEC-007 (#7) BR-007-16, DL-007-10, AR-15, AR-29: 0018-reminders-unique-sending against a real
// MongoDB, on a database no Mongoose model has touched. The server enforces the widened partial
// filter ($in on state): a SENDING row and an identical SCHEDULED one cannot coexist, a SENT one
// frees its place. Conflicts left by 0017's narrower index are resolved to fixed-time, the
// DUPLICATE reason is removed, and a re-run changes nothing.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, type Connection, type mongo, Types } from 'mongoose';
import { remindersModel } from '../../src/migrations/0017-reminders-model.migration.js';
import {
  remindersUniqueSending,
  replaceUniqueIndex,
  temporaryIndex,
  UNIQUE_REMINDER_INDEX,
} from '../../src/migrations/0018-reminders-unique-sending.migration.js';
import { useTestDatabase } from '../support/test-database.js';

describe('0018-reminders-unique-sending (integration)', () => {
  const testDb = useTestDatabase();
  let connection: Connection;
  let db: mongo.Db;
  const USER = new Types.ObjectId();
  const OTHER = new Types.ObjectId();
  const at = (iso: string) => new Date(iso);
  const SEND_AT = at('2099-02-07T13:00:00.000Z');
  const id = (n: string) => new Types.ObjectId(n.padStart(24, '0'));
  const created = (minute: number) =>
    at(`2098-12-01T12:${String(minute).padStart(2, '0')}:00.000Z`);

  const reminder = (n: string, overrides: Record<string, unknown>) => ({
    _id: id(n),
    userId: USER,
    auctionCode: 'A1',
    roundLabel: '2º Leilão',
    dateAt: at('2099-02-08T13:00:00.000Z'),
    leadMinutes: 1440,
    sendAt: SEND_AT,
    scheduledAt: SEND_AT,
    state: 'SCHEDULED',
    status: 'PENDING',
    channel: 'EMAIL',
    cancelReason: null,
    createdAt: created(1),
    updatedAt: created(1),
    ...overrides,
  });
  const byId = (n: string) => db.collection('reminders').findOne({ _id: id(n) });
  const FIXED = { roundLabel: null, dateAt: null, leadMinutes: null, sendAt: SEND_AT };

  beforeAll(async () => {
    connection = await createConnection(testDb.uri).asPromise();
    if (!connection.db) throw new Error('connection has no db');
    db = connection.db;
    // 0017 first: its index holds SCHEDULED only, so SENDING rows may coexist with identical ones.
    await remindersModel.up(db);
    // The old index cannot hold two identical SCHEDULED rows, which no database can contain; it is
    // dropped so the oldest-wins tie-break (no SENDING row) can be seen against a real server too.
    await db.collection('reminders').dropIndex('userId_1_auctionCode_1_roundLabel_1_leadMinutes_1');
    await db.collection('reminders').insertMany([
      // conflict 1: a SENDING row (the newest) and two identical SCHEDULED ones
      reminder('1', { createdAt: created(1) }),
      reminder('2', { createdAt: created(2) }),
      reminder('3', { state: 'SENDING', createdAt: created(3), claimToken: 't' }),
      // conflict 2: only SCHEDULED ones, the oldest keeps its place
      reminder('4', { auctionCode: 'A2', createdAt: created(5) }),
      reminder('5', { auctionCode: 'A2', createdAt: created(4) }),
      // not conflicts: another user, a SENT one, a status the previous release ended, fixed-time
      reminder('6', { userId: OTHER, createdAt: created(1) }),
      reminder('7', { state: 'SENT', status: 'SENT' }),
      reminder('8', { state: 'SENDING', status: 'CANCELLED' }),
      reminder('9', { ...FIXED }),
      // the reason being removed
      reminder('a', { state: 'CANCELLED', status: 'CANCELLED', cancelReason: 'DUPLICATE' }),
      reminder('b', {
        state: 'CANCELLED',
        status: 'CANCELLED',
        cancelReason: 'DATE_REMOVED',
        auctionCode: 'A3',
      }),
    ]);
    await remindersUniqueSending.up(db);
  });

  afterAll(async () => {
    await connection.close();
  });

  it('keeps the SENDING one in the index and makes the other identical ones fixed-time, send time kept', async () => {
    expect(await byId('3')).toMatchObject({ state: 'SENDING', roundLabel: '2º Leilão' });
    for (const n of ['1', '2']) {
      expect(await byId(n)).toMatchObject({ state: 'SCHEDULED', status: 'PENDING', ...FIXED });
      expect(await byId(n)).toMatchObject({ scheduledAt: SEND_AT });
    }
  });

  it('with no SENDING one, the oldest by createdAt keeps its place', async () => {
    expect(await byId('5')).toMatchObject({ roundLabel: '2º Leilão', leadMinutes: 1440 });
    expect(await byId('4')).toMatchObject({ state: 'SCHEDULED', ...FIXED });
  });

  it('leaves alone another user, ended rows and fixed-time ones', async () => {
    expect(await byId('6')).toMatchObject({ roundLabel: '2º Leilão', leadMinutes: 1440 });
    expect(await byId('7')).toMatchObject({ state: 'SENT', roundLabel: '2º Leilão' });
    expect(await byId('8')).toMatchObject({ state: 'SENDING', roundLabel: '2º Leilão' });
  });

  it('removes the DUPLICATE reason and no other', async () => {
    const duplicate = await byId('a');
    expect(duplicate).toMatchObject({ state: 'CANCELLED', status: 'CANCELLED' });
    expect(duplicate).not.toHaveProperty('cancelReason');
    expect(await byId('b')).toMatchObject({ cancelReason: 'DATE_REMOVED' });
  });

  it('the server enforces the widened filter: SENDING and SCHEDULED collide, SENT frees the place', async () => {
    const indexes = await db.collection('reminders').indexes();
    expect(
      indexes.find((index) => index.name?.startsWith('userId_1_auctionCode'))
        ?.partialFilterExpression,
    ).toEqual({
      state: { $in: ['SCHEDULED', 'SENDING'] },
      status: 'PENDING',
      roundLabel: { $type: 'string' },
    });

    const reminders = db.collection('reminders');
    const same = {
      userId: new Types.ObjectId(),
      auctionCode: 'A9',
      roundLabel: '1º Leilão',
      leadMinutes: 60,
      status: 'PENDING',
    };
    await reminders.insertOne({ ...same, state: 'SENDING' });
    await expect(reminders.insertOne({ ...same, state: 'SCHEDULED' })).rejects.toMatchObject({
      code: 11000,
    });
    await expect(reminders.insertOne({ ...same, state: 'SENDING' })).rejects.toMatchObject({
      code: 11000,
    });
    // ended: outside the key (state, and the legacy status the previous release writes)
    await reminders.insertOne({ ...same, state: 'SENT', status: 'SENT' });
    await reminders.insertOne({ ...same, state: 'SENDING', status: 'CANCELLED' });
    await reminders.insertOne({ ...same, state: 'FAILED', status: 'CANCELLED' });
    await reminders.deleteMany({ auctionCode: 'A9' });
  });

  it('is idempotent (AR-29): a re-run changes nothing, not even the index', async () => {
    const reminders = db.collection('reminders');
    const rows = JSON.stringify(await reminders.find().sort({ _id: 1 }).toArray());
    const indexes = JSON.stringify(await reminders.indexes());

    await remindersUniqueSending.up(db);

    expect(JSON.stringify(await reminders.find().sort({ _id: 1 }).toArray())).toBe(rows);
    expect(JSON.stringify(await reminders.indexes())).toBe(indexes);
  });

  describe('swapping the index (AR-15)', () => {
    const NAME = 'userId_1_auctionCode_1_roundLabel_1_leadMinutes_1';
    const names = async () =>
      (await db.collection('reminders').indexes()).map((index) => index.name);
    const filterOf = async (name: string) =>
      (await db.collection('reminders').indexes()).find((index) => index.name === name)
        ?.partialFilterExpression;

    it('MongoDB accepts two unique indexes on the same keys with different filters and names, and refuses an equal filter under another name', async () => {
      const reminders = db.collection('reminders');
      await reminders.createIndexes([temporaryIndex()]);
      expect(await names()).toEqual(expect.arrayContaining([NAME, temporaryIndex().name]));
      await reminders.dropIndex(temporaryIndex().name as string);
      await expect(
        reminders.createIndexes([{ ...UNIQUE_REMINDER_INDEX, name: `${NAME}_probe` }]),
      ).rejects.toMatchObject({ code: 85 }); // IndexOptionsConflict: same keys and options
    });

    it('a conflict that remains at build time fails the swap and leaves the OLD index in place', async () => {
      const reminders = db.collection('reminders');
      const old = {
        state: 'SCHEDULED',
        status: 'PENDING',
        roundLabel: { $type: 'string' },
      };
      // back to the state before 0018: the narrow index, and a SENDING row beside a SCHEDULED twin
      await reminders.dropIndex(NAME);
      await reminders.createIndexes([{ ...UNIQUE_REMINDER_INDEX, partialFilterExpression: old }]);
      const same = {
        userId: new Types.ObjectId(),
        auctionCode: 'A8',
        roundLabel: '1º Leilão',
        leadMinutes: 5,
        status: 'PENDING',
      };
      await reminders.insertMany([
        { ...same, state: 'SENDING' },
        { ...same, state: 'SCHEDULED' },
      ]);

      await expect(replaceUniqueIndex(db)).rejects.toThrow(/^E11000 building /); // no key values (SC-15)

      expect(await filterOf(NAME)).toEqual(old);
      expect(await names()).not.toContain(`${NAME}_0018`);

      // the conflict resolved, the swap goes through
      await reminders.deleteMany({ auctionCode: 'A8' });
      await expect(replaceUniqueIndex(db)).resolves.toBe(true);
      expect(await filterOf(NAME)).toEqual(UNIQUE_REMINDER_INDEX.partialFilterExpression);
      expect(await names()).not.toContain(`${NAME}_0018`);
    });

    it('a run that died with only the temporary index standing is finished: the named index built, the temporary gone', async () => {
      const reminders = db.collection('reminders');
      await reminders.dropIndex(NAME);
      await reminders.createIndexes([temporaryIndex()]);
      expect(await names()).not.toContain(NAME);

      await expect(replaceUniqueIndex(db)).resolves.toBe(true);

      expect(await filterOf(NAME)).toEqual(UNIQUE_REMINDER_INDEX.partialFilterExpression);
      expect(await names()).not.toContain(temporaryIndex().name);
      await expect(replaceUniqueIndex(db)).resolves.toBe(false);
    });
  });
});
