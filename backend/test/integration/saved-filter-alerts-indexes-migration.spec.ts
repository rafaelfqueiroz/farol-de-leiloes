// SPEC-008 BR-008-15, AR-29: 0021-saved-filter-alerts-indexes against a real MongoDB, on a database
// no Mongoose model has touched (so nothing but the migration builds an index). One baseline per
// saved filter is refused by the migration's index alone; running twice changes nothing.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, type Connection, type mongo, Types } from 'mongoose';
import { createSavedFilterAlertsIndexes } from '../../src/migrations/0021-saved-filter-alerts-indexes.migration.js';
import { useTestDatabase } from '../support/test-database.js';

describe('0021-saved-filter-alerts-indexes (integration)', () => {
  const testDb = useTestDatabase();
  let connection: Connection;
  let db: mongo.Db;

  const indexNames = async () =>
    (await db.collection('savedfilteralerts').indexes())
      .map((index) => index.name as string)
      .sort();

  beforeAll(async () => {
    connection = await createConnection(testDb.uri).asPromise();
    if (!connection.db) throw new Error('connection has no db');
    db = connection.db;
  });

  afterAll(async () => {
    await connection.close();
  });

  it('creates the collection and its two indexes', async () => {
    await createSavedFilterAlertsIndexes(db);

    expect(await indexNames()).toEqual(['_id_', 'savedFilterId_1', 'userId_1']);
  });

  it('BR-008-15: refuses a second baseline for the same saved filter', async () => {
    const alerts = db.collection('savedfilteralerts');
    const row = {
      userId: new Types.ObjectId(),
      baselineAt: new Date('2099-01-15'),
      knownCodes: [],
    };
    const savedFilterId = new Types.ObjectId();

    await alerts.insertOne({ ...row, savedFilterId });
    await expect(alerts.insertOne({ ...row, savedFilterId })).rejects.toMatchObject({
      code: 11000,
    });
    await alerts.insertOne({ ...row, savedFilterId: new Types.ObjectId() });
  });

  it('is idempotent (AR-29): running it again changes nothing', async () => {
    const before = await indexNames();

    await createSavedFilterAlertsIndexes(db);

    expect(await indexNames()).toEqual(before);
  });
});
