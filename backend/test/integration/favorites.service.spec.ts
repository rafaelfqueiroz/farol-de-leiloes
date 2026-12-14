// Integration: FavoritesService against a real MongoDB (Testcontainers, TESTING §2). Proves the
// paginated favorites list (AR-35) and the codes lookup against stored documents: account-scoped
// (AR-12, BR-002-02; through the API: test/isolation/favorites.isolation.spec.ts), most recent
// first, counting only active auctions, with page boundaries that neither repeat nor skip.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { ConfigService } from '@nestjs/config';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, type TestingModule } from '@nestjs/testing';
import { type Model, Types } from 'mongoose';
import { AuctionsService } from '../../src/auctions/auctions.service.js';
import {
  AuctionEntity,
  AuctionSchema,
  PhaseModality,
} from '../../src/auctions/schemas/auction.schema.js';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import { Clock } from '../../src/common/clock/clock.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { FakeClock } from '../fakes/fake-clock.js';
import { FavoritesRepository } from '../../src/favorites/favorites.repository.js';
import { FavoritesService } from '../../src/favorites/favorites.service.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import { FavoriteEntity, FavoriteSchema } from '../../src/favorites/schemas/favorite.schema.js';
import { useTestDatabase } from '../support/test-database.js';
import { testConfigService } from '../support/test-env.js';

const USER_A = new Types.ObjectId('64b7f0000000000000000a01');
const USER_B = new Types.ObjectId('64b7f0000000000000000b01');
// SPEC-002: the service is asked as each account, through the context the real factory builds.
const ctxA = await anAccessContext(USER_A.toHexString());
const ctxB = await anAccessContext(USER_B.toHexString());

// Far from any day the suite runs, so activity does not depend on the clock (TS-06).
const LONG_AGO = new Date('2000-01-01T00:00:00.000Z');
const UPDATED = new Date('2026-01-15T12:00:00.000Z');

function auction(code: string, overrides: Record<string, unknown> = {}) {
  const phase = {
    modality: PhaseModality.ONLINE_SALES,
    minimumPrice: Types.Decimal128.fromString('100000'), // AR-17
  };
  return {
    code,
    available: true,
    phases: [phase],
    currentPhase: phase,
    updatedAt: UPDATED,
    ...overrides,
  };
}

describe('FavoritesService (integration)', () => {
  const db = useTestDatabase();
  let moduleRef: TestingModule;
  let service: FavoritesService;

  beforeAll(async () => {
    // As in production (SC-10): the $in lookups must work with sanitizeFilter on.
    applyMongooseDefaults();
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(db.uri),
        MongooseModule.forFeature([
          { name: FavoriteEntity.name, schema: FavoriteSchema },
          { name: AuctionEntity.name, schema: AuctionSchema },
        ]),
      ],
      providers: [
        FavoritesService,
        FavoritesRepository,
        AuctionsService,
        { provide: Clock, useValue: new FakeClock() },
        { provide: CACHE_MANAGER, useValue: {} },
        { provide: ConfigService, useValue: testConfigService() },
      ],
    }).compile();
    service = moduleRef.get(FavoritesService);
    // AR-15: the one-row-per-pair guarantee is the unique index; wait for it (#242).
    await waitForIndexes(moduleRef.get<Model<FavoriteEntity>>(getModelToken(FavoriteEntity.name)));

    const auctions = moduleRef.get<Model<AuctionEntity>>(getModelToken(AuctionEntity.name));
    // BR-004-16: closed means every round date has passed. It was read from the phase's own
    // `phaseDates`; the rounds of SPEC-004 are what the one active predicate reads.
    const closed = { modality: PhaseModality.SFI_AUCTION, phaseDates: [LONG_AGO] };
    const closedRounds = [{ label: '1º Leilão', minimumPrice: null, date: LONG_AGO }];
    const inserted = await auctions.collection.insertMany([
      auction('A1'),
      auction('A2'),
      auction('A3-closed', { phases: [closed], currentPhase: closed, rounds: closedRounds }),
      auction('A4-unavailable', { available: false }),
      auction('B1'),
    ]);
    const idOf = (index: number) => inserted.insertedIds[index];

    // createdAt increases down the list: the last favorite of each user is their newest.
    const favorites = moduleRef.get<Model<FavoriteEntity>>(getModelToken(FavoriteEntity.name));
    const favorite = (
      userId: Types.ObjectId,
      auctionCode: string,
      index: number,
      minute: number,
    ) => ({
      userId,
      auctionCode,
      auction: idOf(index),
      createdAt: new Date(Date.UTC(2026, 0, 15, 12, minute)),
      updatedAt: new Date(Date.UTC(2026, 0, 15, 12, minute)),
    });
    await favorites.collection.insertMany([
      favorite(USER_A, 'A1', 0, 1),
      favorite(USER_B, 'B1', 4, 2),
      favorite(USER_A, 'A2', 1, 3),
      favorite(USER_A, 'A3-closed', 2, 4),
      favorite(USER_B, 'A1', 0, 5),
      favorite(USER_A, 'A4-unavailable', 3, 6),
    ]);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  // AR-28 contract: the list is every favorite (the expand's opt-in listing), active first.
  describe('findPage', () => {
    it("pages every one of the user's favorites, the active ones first, each group newest first", async () => {
      const page = await service.findPage(ctxA, { page: 1, pageSize: 20 });

      // A's favorites, newest first: A4 (unavailable), A3 (closed), A2, A1 -> active first: A2, A1,
      // then A4, A3.
      expect(page).toMatchObject({ total: 4, page: 1, pageSize: 20 });
      expect(page.items.map((item) => [item.code, item.active])).toEqual([
        ['A2', true],
        ['A1', true],
        ['A4-unavailable', false],
        ['A3-closed', false],
      ]);
    });

    it('cuts pages without repeating or skipping, with the total of every page', async () => {
      const first = await service.findPage(ctxA, { page: 1, pageSize: 1 });
      const second = await service.findPage(ctxA, { page: 2, pageSize: 1 });
      const fifth = await service.findPage(ctxA, { page: 5, pageSize: 1 });

      expect(first.items.map((item) => item.code)).toEqual(['A2']);
      expect(second.items.map((item) => item.code)).toEqual(['A1']);
      expect(fifth.items).toEqual([]);
      expect([first.total, second.total, fifth.total]).toEqual([4, 4, 4]);
    });

    it("AR-12: never includes another user's favorites, nor counts them", async () => {
      const page = await service.findPage(ctxB, { page: 1, pageSize: 20 });

      expect(page.total).toBe(2);
      expect(page.items.map((item) => item.code).sort()).toEqual(['A1', 'B1']);
    });
  });

  describe('findCodes', () => {
    it('lists every code the user favorited, active or not, newest first', async () => {
      await expect(service.findCodes(ctxA)).resolves.toEqual([
        'A4-unavailable',
        'A3-closed',
        'A2',
        'A1',
      ]);
    });

    it("AR-12: holds only the user's own codes", async () => {
      await expect(service.findCodes(ctxB)).resolves.toEqual(['A1', 'B1']);
    });

    it('is empty for a user with no favorites', async () => {
      await expect(
        service.findCodes(await anAccessContext(new Types.ObjectId().toString())),
      ).resolves.toEqual([]);
    });
  });

  describe('create (BR-007-04, #158)', () => {
    const rowsOf = (userId: Types.ObjectId, code: string) =>
      moduleRef
        .get<Model<FavoriteEntity>>(getModelToken(FavoriteEntity.name))
        .countDocuments({ userId, auctionCode: code });

    it('two requests at once for the same code both answer the property, with one row', async () => {
      const userId = new Types.ObjectId();
      const ctx = await anAccessContext(userId.toHexString());

      const answers = await Promise.all(Array.from({ length: 6 }, () => service.create(ctx, 'A1')));

      expect(answers.map((answer) => answer.code)).toEqual(Array(6).fill('A1'));
      expect(await rowsOf(userId, 'A1')).toBe(1);
    });

    it('favoriting again answers the property and keeps one row', async () => {
      const userId = new Types.ObjectId();
      const ctx = await anAccessContext(userId.toHexString());

      await service.create(ctx, 'A2');
      await expect(service.create(ctx, 'A2')).resolves.toMatchObject({ code: 'A2' });

      expect(await rowsOf(userId, 'A2')).toBe(1);
    });

    it('allows an unavailable and a past property (owner decision on #5)', async () => {
      const userId = new Types.ObjectId();
      const ctx = await anAccessContext(userId.toHexString());

      await expect(service.create(ctx, 'A4-unavailable')).resolves.toMatchObject({
        code: 'A4-unavailable',
        available: false,
        active: false,
      });
      await expect(service.create(ctx, 'A3-closed')).resolves.toMatchObject({ active: false });

      expect(await service.findCodes(ctx)).toEqual(['A3-closed', 'A4-unavailable']);
    });

    it('refuses an unknown code and leaves no orphan row', async () => {
      const userId = new Types.ObjectId();
      const ctx = await anAccessContext(userId.toHexString());

      await expect(service.create(ctx, 'does-not-exist')).rejects.toMatchObject({
        code: 'AUCTION_NOT_FOUND',
      });

      expect(await service.findCodes(ctx)).toEqual([]);
    });
  });

  describe('findPage: every kind of favorite (BR-007-03, BR-007-05)', () => {
    it('lists every favorite: the active ones first, then withdrawn, past and deleted ones, each newest first (BR-007-05)', async () => {
      const userId = new Types.ObjectId();
      const ctx = await anAccessContext(userId.toHexString());
      const auctions = moduleRef.get<Model<AuctionEntity>>(getModelToken(AuctionEntity.name));
      const favorites = moduleRef.get<Model<FavoriteEntity>>(getModelToken(FavoriteEntity.name));
      const byCode = async (code: string) => (await auctions.findOne({ code }))?._id;
      const at = (minute: number) => new Date(Date.UTC(2026, 1, 1, 12, minute));
      await favorites.collection.insertMany([
        { userId, auctionCode: 'A1', auction: await byCode('A1'), createdAt: at(1) },
        { userId, auctionCode: 'GHOST', auction: new Types.ObjectId(), createdAt: at(2) },
        {
          userId,
          auctionCode: 'A4-unavailable',
          auction: await byCode('A4-unavailable'),
          createdAt: at(3),
        },
        { userId, auctionCode: 'A3-closed', auction: await byCode('A3-closed'), createdAt: at(4) },
      ]);

      const page = await service.findPage(ctx, { page: 1, pageSize: 20 });

      expect(page.total).toBe(4);
      // A1 is the only active one; the rest are newest first: A3-closed (every round date passed
      // by the fixed clock), A4-unavailable (withdrawn), GHOST (deleted from the base).
      expect(page.items.map((item) => [item.code, item.active, item.auction === null])).toEqual([
        ['A1', true, false],
        ['A3-closed', false, false],
        ['A4-unavailable', false, false],
        ['GHOST', false, true],
      ]);
      expect(page.items.map((item) => item.addedAt)).toEqual([at(1), at(4), at(3), at(2)]);
    });

    it('pages after that order without repeating or skipping, and AR-12: never another account', async () => {
      const ctx = await anAccessContext(USER_A.toHexString());

      const first = await service.findPage(ctx, { page: 1, pageSize: 3 });
      const second = await service.findPage(ctx, { page: 2, pageSize: 3 });

      expect([first.total, second.total]).toEqual([4, 4]);
      // A's favorites, newest first: A4 (withdrawn), A3 (closed), A2, A1 -> active first: A2, A1,
      // then A4, A3. Page size 3 straddles the two groups.
      expect(first.items.map((item) => item.code)).toEqual(['A2', 'A1', 'A4-unavailable']);
      expect(second.items.map((item) => item.code)).toEqual(['A3-closed']);
    });
  });
});
