// SPEC-008 BR-008-02, AR-29: 0020-notification-preferences-indexes against a real MongoDB, on a
// database no Mongoose model has touched. The one-row-per-(account, event, channel) rule must hold on
// the migration's index alone; running it twice changes nothing.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, type Connection, type mongo, Types } from 'mongoose';
import { createNotificationPreferencesIndexes } from '../../src/migrations/0020-notification-preferences-indexes.migration.js';
import { useTestDatabase } from '../support/test-database.js';

describe('0020-notification-preferences-indexes (integration)', () => {
  const testDb = useTestDatabase();
  let connection: Connection;
  let db: mongo.Db;

  const indexNames = async () =>
    (await db.collection('notificationpreferences').indexes())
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

  it('creates the collection and the unique index when neither exists', async () => {
    await createNotificationPreferencesIndexes(db);

    expect(await indexNames()).toEqual(['_id_', 'userId_1_eventType_1_channel_1']);
  });

  it('BR-008-02: refuses a second row for the same account, event type and channel', async () => {
    const rows = db.collection('notificationpreferences');
    const row = {
      userId: new Types.ObjectId(),
      eventType: 'PROPERTY_DATE_REMINDER',
      channel: 'EMAIL',
    };

    await rows.insertOne({ ...row, enabled: false });
    await expect(rows.insertOne({ ...row, enabled: true })).rejects.toMatchObject({ code: 11000 });
    await rows.insertOne({ ...row, userId: new Types.ObjectId(), enabled: true });
  });

  it('is idempotent (AR-29): running it again changes nothing', async () => {
    const before = await indexNames();

    await createNotificationPreferencesIndexes(db);

    expect(await indexNames()).toEqual(before);
  });
});
