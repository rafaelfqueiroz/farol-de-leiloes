// SPEC-007 (#7) BR-007-09, AR-15, AR-29: 0016-saved-filter-names against a real MongoDB, on a
// database no Mongoose model has touched (so only the migration builds an index). Collisions are
// resolved, every existing filter gets a place, the unique indexes then hold, and a re-run changes
// nothing.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, type Connection, type mongo, Types } from 'mongoose';
import { savedFilterNames } from '../../src/migrations/0016-saved-filter-names.migration.js';
import { useTestDatabase } from '../support/test-database.js';

describe('0016-saved-filter-names (integration)', () => {
  const testDb = useTestDatabase();
  let connection: Connection;
  let db: mongo.Db;
  const USER = new Types.ObjectId();
  const OTHER = new Types.ObjectId();

  const rows = (userId: Types.ObjectId) =>
    db.collection('savedfilters').find({ userId }).sort({ createdAt: 1 }).toArray();
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));

  beforeAll(async () => {
    connection = await createConnection(testDb.uri).asPromise();
    if (!connection.db) throw new Error('connection has no db');
    db = connection.db;
    const filters = db.collection('savedfilters');
    // the previous release's index: exact name, unique per user
    await filters.createIndex({ userId: 1, name: 1 }, { unique: true });
    await filters.insertMany([
      { userId: USER, name: 'Natal casas', filters: {}, createdAt: at(1) },
      { userId: USER, name: 'natal casas ', filters: {}, createdAt: at(2) },
      { userId: USER, name: ' NATAL CASAS', filters: {}, createdAt: at(3) },
      { userId: USER, name: 'Recife', filters: {}, createdAt: at(4) },
      { userId: OTHER, name: 'Natal casas', filters: {}, createdAt: at(1) },
    ]);
    await savedFilterNames.up(db);
  });

  afterAll(async () => {
    await connection.close();
  });

  it('keeps the first of a collision and suffixes the later ones', async () => {
    expect((await rows(USER)).map((row) => row['name'])).toEqual([
      'Natal casas',
      'natal casas (2)',
      'NATAL CASAS (3)',
      'Recife',
    ]);
  });

  it('gives every existing filter its key and the next place, oldest first (the seed)', async () => {
    expect((await rows(USER)).map((row) => [row['nameKey'], row['slot']])).toEqual([
      ['natal casas', 1],
      ['natal casas (2)', 2],
      ['natal casas (3)', 3],
      ['recife', 4],
    ]);
    expect((await rows(OTHER)).map((row) => [row['nameKey'], row['slot']])).toEqual([
      ['natal casas', 1],
    ]);
  });

  it('builds the unique indexes, so a duplicate key or place is refused', async () => {
    const filters = db.collection('savedfilters');
    const base = { userId: USER, filters: {}, createdAt: at(9) };

    await expect(
      filters.insertOne({ ...base, name: 'Outro', nameKey: 'recife', slot: 9 }),
    ).rejects.toMatchObject({ code: 11000 });
    await expect(
      filters.insertOne({ ...base, name: 'Outro', nameKey: 'outro', slot: 4 }),
    ).rejects.toMatchObject({ code: 11000 });
    // another user is not affected, and the previous release's documents (no key, no place) coexist
    await filters.insertOne({ ...base, userId: OTHER, name: 'Outro', nameKey: 'recife', slot: 4 });
    await filters.insertOne({ ...base, name: 'Legado 1' });
    await filters.insertOne({ ...base, name: 'Legado 2' });
  });

  it('keeps the old exact-name index (AR-28) and builds the two partial ones', async () => {
    const indexes = await db.collection('savedfilters').indexes();

    expect(indexes.map((index) => index.name).sort()).toEqual([
      '_id_',
      'userId_1_nameKey_1',
      'userId_1_name_1',
      'userId_1_slot_1',
    ]);
    expect(indexes.find((i) => i.name === 'userId_1_slot_1')?.['partialFilterExpression']).toEqual({
      slot: { $exists: true },
    });
  });

  it('is idempotent (AR-29): a re-run touches nothing that is done, and numbers what is new', async () => {
    const done = JSON.stringify((await rows(USER)).filter((row) => row['slot'] !== undefined));
    const indexes = JSON.stringify(await db.collection('savedfilters').indexes());

    await savedFilterNames.up(db); // the two legacy rows added above get a key and a place

    const after = await rows(USER);
    expect(JSON.stringify(after.filter((row) => !String(row['name']).startsWith('Legado')))).toBe(
      done,
    );
    const legacy = after.filter((row) => String(row['name']).startsWith('Legado'));
    expect(legacy.map((row) => [row['nameKey'], row['slot']])).toEqual([
      ['legado 1', 5],
      ['legado 2', 6],
    ]);
    const settled = JSON.stringify(after);
    await savedFilterNames.up(db);
    expect(JSON.stringify(await rows(USER))).toBe(settled);
    expect(JSON.stringify(await db.collection('savedfilters').indexes())).toBe(indexes);
  });
});
