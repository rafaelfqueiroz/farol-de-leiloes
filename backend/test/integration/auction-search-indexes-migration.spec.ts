// SPEC-005 AR-29: 0015-auction-search-indexes against a real MongoDB, on a database no Mongoose
// model has touched (so nothing but the migration builds an index). Running twice changes nothing.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, type Connection, type mongo } from 'mongoose';
import { createAuctionSearchIndexes } from '../../src/migrations/0015-auction-search-indexes.migration.js';
import { useTestDatabase } from '../support/test-database.js';

describe('0015-auction-search-indexes (integration)', () => {
  const testDb = useTestDatabase();
  let connection: Connection;
  let db: mongo.Db;

  const indexNames = async () =>
    (await db.collection('auctions').indexes()).map((index) => index.name as string).sort();

  beforeAll(async () => {
    connection = await createConnection(testDb.uri).asPromise();
    if (!connection.db) throw new Error('connection has no db');
    db = connection.db;
  });

  afterAll(async () => {
    await connection.close();
  });

  it('creates the three indexes on an empty collection', async () => {
    await createAuctionSearchIndexes(db);

    expect(await indexNames()).toEqual([
      '_id_',
      'available_1_occupancy_1',
      'available_1_paymentMethods_1',
      'available_1_propertyType_1',
    ]);
  });

  it('is idempotent (AR-29): running it again changes nothing', async () => {
    const before = await indexNames();

    await createAuctionSearchIndexes(db);

    expect(await indexNames()).toEqual(before);
  });
});
