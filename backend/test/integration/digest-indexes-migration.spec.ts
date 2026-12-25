// SPEC-008 BR-008-23, AR-29: 0022-digest-indexes against a real MongoDB, on a database no Mongoose
// model has touched (so nothing but the migration builds an index). One delivery row per account and
// one run a day and kind are refused by the migration's indexes alone; running twice changes nothing.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, type Connection, type mongo, Types } from 'mongoose';
import { createDigestIndexes } from '../../src/migrations/0022-digest-indexes.migration.js';
import { useTestDatabase } from '../support/test-database.js';

describe('0022-digest-indexes (integration)', () => {
  const testDb = useTestDatabase();
  let connection: Connection;
  let db: mongo.Db;

  const indexNames = async (collection: string) =>
    (await db.collection(collection).indexes()).map((index) => index.name as string).sort();
  const allNames = async () => ({
    digestdeliveries: await indexNames('digestdeliveries'),
    digestruns: await indexNames('digestruns'),
    auctions: await indexNames('auctions'),
  });

  beforeAll(async () => {
    connection = await createConnection(testDb.uri).asPromise();
    if (!connection.db) throw new Error('connection has no db');
    db = connection.db;
    // A property already there, as in production: nothing of it is rewritten.
    await db.collection('auctions').insertOne({ code: 'A1', available: true });
  });

  afterAll(async () => {
    await connection.close();
  });

  it('creates the collections and the indexes, and touches no document', async () => {
    await createDigestIndexes(db);

    expect(await allNames()).toEqual({
      digestdeliveries: ['_id_', 'day_1_state_1', 'userId_1'],
      digestruns: ['_id_', 'day_1_kind_1'],
      auctions: ['_id_', 'available_1_listSeenAt_1'],
    });
    expect(await db.collection('auctions').findOne({}, { projection: { _id: 0 } })).toEqual({
      code: 'A1',
      available: true,
    });
  });

  it('BR-008-23: refuses a second row for an account and a second run of a day and kind', async () => {
    const userId = new Types.ObjectId();
    await db.collection('digestdeliveries').insertOne({ userId });
    await expect(db.collection('digestdeliveries').insertOne({ userId })).rejects.toMatchObject({
      code: 11000,
    });

    const run = { day: '2099-03-09', kind: 'SEND' };
    await db.collection('digestruns').insertOne({ ...run });
    await expect(db.collection('digestruns').insertOne({ ...run })).rejects.toMatchObject({
      code: 11000,
    });
    await db.collection('digestruns').insertOne({ ...run, kind: 'PRIME' });
  });

  it('is idempotent (AR-29): running it again changes nothing', async () => {
    const before = await allNames();

    await createDigestIndexes(db);

    expect(await allNames()).toEqual(before);
  });
});
