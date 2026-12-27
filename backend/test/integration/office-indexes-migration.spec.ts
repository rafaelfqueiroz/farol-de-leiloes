// SPEC-011 (#11) AR-29: 0023-office-indexes against a real MongoDB, on a database no Mongoose model has
// touched (so nothing but the migration builds an index). The rules that hold under a race are
// refused by the migration's indexes alone; running twice changes nothing.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, type Connection, type mongo, Types } from 'mongoose';
import { createOfficeIndexes } from '../../src/migrations/0023-office-indexes.migration.js';
import { useTestDatabase } from '../support/test-database.js';

const DUPLICATE_KEY = { code: 11000 };

describe('0023-office-indexes (integration)', () => {
  const testDb = useTestDatabase();
  let connection: Connection;
  let db: mongo.Db;
  let code = 0;

  const indexesOf = async (collection: string) =>
    (await db.collection(collection).indexes()).sort((a, b) =>
      (a.name as string).localeCompare(b.name as string),
    );
  /** One membership row; every row has its own code unless the test says so. */
  const add = (row: { ownerId: Types.ObjectId } & Record<string, unknown>) =>
    db.collection('officeMemberships').insertOne({
      ownerType: 'office',
      userId: new Types.ObjectId(),
      role: 'member',
      status: 'active',
      code: `c${(code += 1)}`,
      ...row,
    });

  beforeAll(async () => {
    connection = await createConnection(testDb.uri).asPromise();
    if (!connection.db) throw new Error('connection has no db');
    db = connection.db;
    // An account already there, as in production: nothing of it is rewritten.
    await db.collection('users').insertOne({ email: 'a@example.test' });
  });

  afterAll(async () => {
    await connection.close();
  });

  it('creates the collections and the indexes, and touches no document', async () => {
    const created = await createOfficeIndexes(db);

    expect(created).toEqual({
      offices: ['subscriptionRef_1'],
      officeMemberships: [
        'userId_1',
        'one_active_membership_per_account',
        'one_active_owner_per_office',
        'ownerType_1_ownerId_1_userId_1',
        'ownerType_1_ownerId_1_code_1',
      ],
    });
    expect((await indexesOf('offices')).map(({ name }) => name)).toEqual([
      '_id_',
      'subscriptionRef_1',
    ]);
    expect(await db.collection('users').findOne({}, { projection: { _id: 0 } })).toEqual({
      email: 'a@example.test',
    });
  });

  it('BR-011-02: refuses a second office for a subscription', async () => {
    await db.collection('offices').insertOne({ subscriptionRef: 'ref-1' });
    await expect(
      db.collection('offices').insertOne({ subscriptionRef: 'ref-1' }),
    ).rejects.toMatchObject(DUPLICATE_KEY);
  });

  it('BR-011-04: one active membership per account; ended ones do not count', async () => {
    const userId = new Types.ObjectId();
    await add({ ownerId: new Types.ObjectId(), userId, status: 'ended' });
    await add({ ownerId: new Types.ObjectId(), userId });
    await expect(add({ ownerId: new Types.ObjectId(), userId })).rejects.toMatchObject(
      DUPLICATE_KEY,
    );
  });

  it('BR-011-39: one active owner per office; a former owner does not count', async () => {
    const ownerId = new Types.ObjectId();
    await add({ ownerId, role: 'owner', status: 'ended' });
    await add({ ownerId, role: 'owner' });
    await add({ ownerId });
    await expect(add({ ownerId, role: 'owner' })).rejects.toMatchObject(DUPLICATE_KEY);
  });

  it('one row per person and office, but any number of erased ones, and no code twice', async () => {
    const [ownerId, userId] = [new Types.ObjectId(), new Types.ObjectId()];
    await add({ ownerId, userId, status: 'ended' });
    await expect(add({ ownerId, userId })).rejects.toMatchObject(DUPLICATE_KEY);
    await add({ ownerId, userId: null, status: 'ended', code: 'same' });
    await add({ ownerId, userId: null, status: 'ended' });
    await expect(add({ ownerId, code: 'same' })).rejects.toMatchObject(DUPLICATE_KEY);
    await add({ ownerId: new Types.ObjectId(), code: 'same' });
  });

  it('is idempotent (AR-29): running it again changes nothing', async () => {
    const before = [await indexesOf('offices'), await indexesOf('officeMemberships')];

    await createOfficeIndexes(db);

    expect([await indexesOf('offices'), await indexesOf('officeMemberships')]).toEqual(before);
  });
});
