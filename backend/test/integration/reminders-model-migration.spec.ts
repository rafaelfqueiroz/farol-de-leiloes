// SPEC-007 (#7) BR-007-16, AR-28, AR-29: 0017-reminders-model against a real MongoDB, on a database
// no Mongoose model has touched (so only the migration builds an index). Every reminder gets its
// state, property number and round; one that cannot be resolved stays scheduled as a fixed-time
// reminder; two identical ones both survive; the unique index then holds; a re-run changes nothing.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, type Connection, type mongo, Types } from 'mongoose';
import { remindersModel } from '../../src/migrations/0017-reminders-model.migration.js';
import { useTestDatabase } from '../support/test-database.js';

describe('0017-reminders-model (integration)', () => {
  const testDb = useTestDatabase();
  let connection: Connection;
  let db: mongo.Db;
  const USER = new Types.ObjectId();
  const OTHER = new Types.ObjectId();
  const WITH_ROUNDS = new Types.ObjectId();
  const NO_ROUNDS = new Types.ObjectId();
  const GONE = new Types.ObjectId();
  const at = (iso: string) => new Date(iso);
  // Brasília is UTC-3: 10h00 there is 13:00Z.
  const FIRST = at('2099-02-01T13:00:00.000Z');
  const SECOND = at('2099-02-08T13:00:00.000Z');
  const created = (minute: number) =>
    at(`2098-12-01T12:${String(minute).padStart(2, '0')}:00.000Z`);

  const reminder = (id: string, overrides: Record<string, unknown>) => ({
    _id: new Types.ObjectId(id.padStart(24, '0')),
    userId: USER,
    auction: WITH_ROUNDS,
    channel: 'EMAIL',
    scheduledAt: at('2099-02-07T13:00:00.000Z'),
    status: 'PENDING',
    createdAt: created(1),
    updatedAt: created(1),
    ...overrides,
  });
  const byId = (id: string) =>
    db.collection('reminders').findOne({ _id: new Types.ObjectId(id.padStart(24, '0')) });

  beforeAll(async () => {
    connection = await createConnection(testDb.uri).asPromise();
    if (!connection.db) throw new Error('connection has no db');
    db = connection.db;
    await db.collection('auctions').insertMany([
      {
        _id: WITH_ROUNDS,
        code: 'A1',
        rounds: [
          { label: '1º Leilão', date: FIRST },
          { label: '2º Leilão', date: SECOND },
        ],
      },
      { _id: NO_ROUNDS, code: 'A2' },
    ]);
    await db.collection('reminders').insertMany([
      reminder('1', {}), // 1 day before the 2nd round
      reminder('2', { createdAt: created(2), channel: 'SMS' }), // identical to 1, an SMS one
      reminder('3', { scheduledAt: at('2099-01-31T13:00:00.000Z'), createdAt: created(3) }), // 1st round, 1 day
      reminder('4', { userId: OTHER, createdAt: created(1) }), // identical to 1, but another user
      reminder('5', { auction: NO_ROUNDS, createdAt: created(4) }), // rounds never collected
      reminder('6', { auction: GONE, createdAt: created(5) }), // the auction is gone
      reminder('7', {
        status: 'SENT',
        channel: 'WHATSAPP',
        createdAt: created(6),
        updatedAt: at('2099-02-07T13:01:00.000Z'),
      }),
      reminder('8', { status: 'CANCELLED', createdAt: created(7) }),
    ]);
    await remindersModel.up(db);
  });

  afterAll(async () => {
    await connection.close();
  });

  it('gives a resolvable reminder its property, round, lead time and send time', async () => {
    expect(await byId('1')).toMatchObject({
      state: 'SCHEDULED',
      status: 'PENDING', // the legacy fields stay (AR-28)
      auctionCode: 'A1',
      roundLabel: '2º Leilão',
      dateAt: SECOND,
      leadMinutes: 1440,
      sendAt: at('2099-02-07T13:00:00.000Z'),
      channel: 'EMAIL',
    });
    expect(await byId('3')).toMatchObject({ roundLabel: '1º Leilão', leadMinutes: 1440 });
  });

  it('turns every channel into EMAIL and keeps the history of a sent or cancelled one', async () => {
    expect(await byId('2')).toMatchObject({ channel: 'EMAIL' });
    expect(await byId('7')).toMatchObject({
      state: 'SENT',
      status: 'SENT',
      channel: 'EMAIL',
      roundLabel: '2º Leilão',
      sentAt: at('2099-02-07T13:01:00.000Z'),
    });
    expect(await byId('8')).toMatchObject({ state: 'CANCELLED', status: 'CANCELLED' });
  });

  it('BR-007-16: the later of two identical reminders keeps its time as a fixed-time one, nothing lost', async () => {
    expect(await byId('2')).toMatchObject({
      state: 'SCHEDULED',
      roundLabel: null,
      dateAt: null,
      leadMinutes: null,
      sendAt: at('2099-02-07T13:00:00.000Z'),
    });
    // another user's identical reminder is not a duplicate
    expect(await byId('4')).toMatchObject({ roundLabel: '2º Leilão', leadMinutes: 1440 });
  });

  it('a pending reminder whose round cannot be resolved stays scheduled, fixed-time, never cancelled', async () => {
    expect(await byId('5')).toMatchObject({
      state: 'SCHEDULED',
      status: 'PENDING',
      auctionCode: 'A2',
      roundLabel: null,
      sendAt: at('2099-02-07T13:00:00.000Z'),
    });
    const gone = await byId('6');
    expect(gone).toMatchObject({ state: 'SCHEDULED', roundLabel: null });
    expect(gone).not.toHaveProperty('auctionCode');
  });

  it('builds the indexes; the unique one refuses an identical scheduled reminder and spares the rest', async () => {
    const indexes = await db.collection('reminders').indexes();
    expect(indexes.map((index) => index.name).sort()).toEqual([
      '_id_',
      'auctionCode_1_state_1',
      'state_1_sendAt_1',
      'userId_1_auctionCode_1_roundLabel_1_leadMinutes_1',
    ]);
    const unique = indexes.find((i) => i.name?.startsWith('userId_1_auctionCode'));
    expect(unique).toMatchObject({
      unique: true,
      partialFilterExpression: {
        state: 'SCHEDULED',
        status: 'PENDING',
        roundLabel: { $type: 'string' },
      },
    });

    const reminders = db.collection('reminders');
    const same = {
      userId: USER,
      auctionCode: 'A1',
      roundLabel: '2º Leilão',
      leadMinutes: 1440,
      status: 'PENDING',
    };
    await expect(reminders.insertOne({ ...same, state: 'SCHEDULED' })).rejects.toMatchObject({
      code: 11000,
    });
    // not scheduled, another lead time, or fixed-time: outside the key
    await reminders.insertOne({ ...same, state: 'SENT', status: 'SENT' });
    // AR-28: the previous release marked it SENT without touching `state`
    await reminders.insertOne({ ...same, state: 'SCHEDULED', status: 'SENT' });
    await reminders.insertOne({ ...same, leadMinutes: 60, state: 'SCHEDULED' });
    await reminders.insertOne({ ...same, roundLabel: null, state: 'SCHEDULED' });
    await reminders.insertOne({ ...same, roundLabel: null, state: 'SCHEDULED' });
    await reminders.deleteMany({ leadMinutes: { $in: [60] } });
  });

  it('is idempotent (AR-29): a re-run touches nothing that is done, and migrates what is new', async () => {
    const reminders = db.collection('reminders');
    const done = JSON.stringify(
      await reminders
        .find({ state: { $exists: true } })
        .sort({ _id: 1 })
        .toArray(),
    );
    const indexes = JSON.stringify(await reminders.indexes());
    // a row the previous release wrote after the migration (a rollback and a new deploy)
    await reminders.insertOne(
      reminder('9', { scheduledAt: at('2099-02-08T12:00:00.000Z'), createdAt: created(8) }),
    );

    await remindersModel.up(db);

    expect(await byId('9')).toMatchObject({
      state: 'SCHEDULED',
      roundLabel: '2º Leilão',
      leadMinutes: 60,
    });
    const after = await reminders
      .find({ state: { $exists: true }, _id: { $ne: new Types.ObjectId('9'.padStart(24, '0')) } })
      .sort({ _id: 1 })
      .toArray();
    expect(JSON.stringify(after)).toBe(done);
    const settled = JSON.stringify(await reminders.find().sort({ _id: 1 }).toArray());
    await remindersModel.up(db);
    expect(JSON.stringify(await reminders.find().sort({ _id: 1 }).toArray())).toBe(settled);
    expect(JSON.stringify(await reminders.indexes())).toBe(indexes);
  });
});
