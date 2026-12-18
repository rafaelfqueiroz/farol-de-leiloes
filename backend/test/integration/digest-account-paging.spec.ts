// SPEC-008 / AR-35: one page of the digest's account ids costs about its size in index reads, however
// many records lie after the cursor. Over a real MongoDB (Testcontainers), measured with its
// profiler on the queries the repositories really send: 40 accounts with 3 records each, so 120
// records, 90 of them after the 10th account. The commands the repositories really send are read from
// the driver as they leave and then explained: the database profiler is not used, because it drops
// entries when the server is busy (#297).
import { getConnectionToken, getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, type TestingModule } from '@nestjs/testing';
import type { mongo } from 'mongoose';
import { type Connection, type Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import { FavoritesRepository } from '../../src/favorites/favorites.repository.js';
import { FavoriteEntity, FavoriteSchema } from '../../src/favorites/schemas/favorite.schema.js';
import { SavedFilterAlertsRepository } from '../../src/saved-filters/saved-filter-alerts.repository.js';
import {
  SavedFilterAlertEntity,
  SavedFilterAlertSchema,
} from '../../src/saved-filters/schemas/saved-filter-alert.schema.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { useTestDatabase } from '../support/test-database.js';

/** The nth account's id: ascending with n. */
const accountId = (n: number) => new Types.ObjectId(n.toString(16).padStart(24, '0'));
const ids = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => accountId(from + index).toString());

const ACCOUNTS = 40;
const PER_ACCOUNT = 3;

describe('paging the accounts of the digest (integration)', () => {
  const db = useTestDatabase();
  let moduleRef: TestingModule;
  let connection: Connection;
  let favorites: FavoritesRepository;
  let alerts: SavedFilterAlertsRepository;

  beforeAll(async () => {
    applyMongooseDefaults(); // as in production (SC-10): the operators must survive sanitizeFilter
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(db.uri, { monitorCommands: true }),
        MongooseModule.forFeature([
          { name: FavoriteEntity.name, schema: FavoriteSchema },
          { name: SavedFilterAlertEntity.name, schema: SavedFilterAlertSchema },
        ]),
      ],
      providers: [FavoritesRepository, SavedFilterAlertsRepository],
    }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    favorites = moduleRef.get(FavoritesRepository);
    alerts = moduleRef.get(SavedFilterAlertsRepository);
    const favoriteModel = moduleRef.get<Model<unknown>>(getModelToken(FavoriteEntity.name));
    const alertModel = moduleRef.get<Model<unknown>>(getModelToken(SavedFilterAlertEntity.name));
    await waitForIndexes(favoriteModel, alertModel);
    const rows = Array.from({ length: ACCOUNTS * PER_ACCOUNT }, (_, index) => ({
      userId: accountId(Math.floor(index / PER_ACCOUNT) + 1),
      n: index,
    }));
    await favoriteModel.collection.insertMany(
      rows.map(({ userId, n }) => ({
        userId,
        auctionCode: `C${n}`,
        auction: new Types.ObjectId(),
      })),
    );
    await alertModel.collection.insertMany(
      rows.map(({ userId }) => ({
        userId,
        savedFilterId: new Types.ObjectId(),
        baselineAt: new Date('2026-03-01T00:00:00.000Z'),
        knownCodes: [],
      })),
    );
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  /** Runs `work` and adds up what its queries of `collection` examine, one explain each. */
  async function examinedBy<T>(collection: string, work: () => Promise<T>) {
    const database = connection.db;
    if (!database) throw new Error('not connected');
    const sent: mongo.Document[] = [];
    const record = (event: mongo.CommandStartedEvent) => {
      const command = event.command;
      if (['find', 'aggregate', 'distinct', 'count'].some((name) => command[name] === collection)) {
        sent.push(command);
      }
    };
    const client = connection.getClient();
    client.on('commandStarted', record);
    let result: T;
    try {
      result = await work();
    } finally {
      client.off('commandStarted', record);
    }

    let keys = 0;
    let docs = 0;
    for (const command of sent) {
      // the session and routing fields the driver adds are not part of the query
      const query = Object.fromEntries(
        Object.entries(command).filter(
          ([field]) => !['lsid', 'txnNumber'].includes(field) && !field.startsWith('$'),
        ),
      );
      const explained = await database.command({ explain: query, verbosity: 'executionStats' });
      const stats = explained['executionStats'] as {
        totalKeysExamined: number;
        totalDocsExamined: number;
      };
      keys += stats.totalKeysExamined;
      docs += stats.totalDocsExamined;
    }
    return { result, operations: sent.length, keys, docs };
  }

  describe.each([
    ['favorites', () => favorites],
    ['savedfilteralerts', () => alerts],
  ] as const)('%s', (collection, repository) => {
    it.each([
      ['the first page', null, ids(1, 5)],
      ['the page after the 10th account', accountId(10).toString(), ids(11, 15)],
    ])('AR-35: %s of 5 examines about 5 index keys, not the rest', async (_, after, expected) => {
      const measured = await examinedBy(collection, () =>
        repository().pageAccountIdsByJob(after, 5),
      );

      expect(measured.result).toEqual({ accountIds: expected, next: expected[4] });
      expect(measured.operations).toBe(5); // one seek per account answered, all of them seen
      expect(measured.keys).toBeLessThanOrEqual(10);
      expect(measured.docs).toBeLessThanOrEqual(5);
    });

    it('BR-008-24: the last page holds what is left and says there is no more', async () => {
      expect(await repository().pageAccountIdsByJob(accountId(38).toString(), 5)).toEqual({
        accountIds: ids(39, 40),
        next: null,
      });
    });
  });
});
