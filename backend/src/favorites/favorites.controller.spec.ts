// HTTP contract of the favorites endpoints (TESTING §2): pagination (AR-35), the codes lookup and
// the request DTO (AR-34), with FavoritesService stubbed and the signed-in user faked
// (test/support/http-app.ts). Owner scoping against a real database is in
// test/integration/favorites.service.spec.ts.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { FavoritesController } from './favorites.controller.js';
import { FavoritesService } from './favorites.service.js';
import { createHttpApp, TEST_USER } from '../../test/support/http-app.js';

// SPEC-002: the controller hands the service the request's AccessContext, built for the signed-in
// user (BR-002-11), never an id from the request.
const AS_TEST_USER = expect.objectContaining({ accountId: TEST_USER.userId });
import { itAnswersPages } from '../../test/support/pagination-contract.js';
import type { Auction } from '../auctions/interfaces/auction.interface.js';
import { Decimal } from '../common/money/money.js';

// The modality as the JSON carries it; the enum lives in the auctions schema (AR-09).
const ONLINE_SALES = 'ONLINE_SALES' as Auction['phases'][number]['modality'];

const AUCTION: Auction = {
  code: '1444400000001',
  title: 'Casa',
  address: { city: 'Natal', state: 'RN' },
  appraisalPrice: new Decimal('150000'),
  phases: [{ modality: ONLINE_SALES, minimumPrice: new Decimal('90000.5') }],
  currentPhase: { modality: ONLINE_SALES, minimumPrice: new Decimal('90000.5') },
  active: true,
  currentMinimumPrice: new Decimal('90000.5'),
  discountPercent: new Decimal('40'),
  propertyType: 'Casa',
  rounds: [],
  roundStandings: [],
  currentRound: null,
  paymentMethods: null,
  expenseRules: null,
  documents: {
    edital: { available: false, url: null, retrievedAt: null },
    matricula: { available: false, retrievedAt: null },
  },
  occupancy: null,
  listSeenAt: null,
  detailsCollectedAt: null,
  detailsUrl: null,
  imageUrl: null,
  photoUrls: [],
  matriculaUrl: null,
  hasMatricula: false,
  editalUrl: null,
  description: null,
  fulfilled: true,
  available: true,
  updatedAt: new Date('2026-01-15T12:00:00.000Z'),
};

// AR-17: money leaves as strings of reais with two decimals.
const PHASE_JSON = { modality: ONLINE_SALES, minimumPrice: '90000.50' };
// The fields the API does not expose (AR-36): the collection bookkeeping of SPEC-004.
const { rounds, roundStandings, listSeenAt, ...EXPOSED } = AUCTION;
void [rounds, roundStandings, listSeenAt];
const AUCTION_JSON = {
  ...EXPOSED,
  appraisalPrice: '150000.00',
  currentMinimumPrice: '90000.50',
  discountPercent: '40.00',
  phases: [PHASE_JSON],
  currentPhase: PHASE_JSON,
  // BR-005-22: nothing collected is unknown (null), never empty (SPEC-005).
  rounds: null,
  lastSeenAt: null,
  updatedAt: '2026-01-15T12:00:00.000Z',
};

describe('FavoritesController over HTTP', () => {
  const favorites = {
    findPage: vi.fn(),
    findPageIncludingUnavailable: vi.fn(),
    findCodes: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
  };
  let app: INestApplication;

  beforeAll(async () => {
    app = await createHttpApp({
      controllers: [FavoritesController],
      providers: [{ provide: FavoritesService, useValue: favorites }],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /api/favorites', () => {
    itAnswersPages({
      app: () => app,
      path: '/api/favorites',
      method: favorites.findPage,
      pageArg: 1,
      item: AUCTION,
      expectedItem: AUCTION_JSON,
    });

    it("AR-12: pages the signed-in user's favorites only", async () => {
      favorites.findPage.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });

      await request(app.getHttpServer()).get('/api/favorites').expect(200);

      expect(favorites.findPage).toHaveBeenCalledWith(AS_TEST_USER, { page: 1, pageSize: 20 });
    });
  });

  describe('GET /api/favorites?includeUnavailable=true (AR-28 expand)', () => {
    it('answers every favorite with its active flag, a deleted property as auction null', async () => {
      favorites.findPageIncludingUnavailable.mockResolvedValue({
        items: [
          { code: AUCTION.code, active: true, addedAt: AUCTION.updatedAt, auction: AUCTION },
          { code: 'DELETED', active: false, addedAt: AUCTION.updatedAt, auction: null },
        ],
        total: 2,
        page: 1,
        pageSize: 20,
      });

      const response = await request(app.getHttpServer())
        .get('/api/favorites?includeUnavailable=true')
        .expect(200);

      expect(response.body).toEqual({
        items: [
          {
            code: AUCTION.code,
            active: true,
            addedAt: '2026-01-15T12:00:00.000Z',
            auction: AUCTION_JSON,
          },
          { code: 'DELETED', active: false, addedAt: '2026-01-15T12:00:00.000Z', auction: null },
        ],
        total: 2,
        page: 1,
        pageSize: 20,
      });
      expect(favorites.findPageIncludingUnavailable).toHaveBeenCalledWith(AS_TEST_USER, {
        page: 1,
        pageSize: 20,
      });
    });

    it('keeps the default answer when the flag is false or absent', async () => {
      favorites.findPage.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
      favorites.findPageIncludingUnavailable.mockClear();

      await request(app.getHttpServer()).get('/api/favorites?includeUnavailable=false').expect(200);

      expect(favorites.findPageIncludingUnavailable).not.toHaveBeenCalled();
    });

    it('refuses a flag that is not true or false', async () => {
      await request(app.getHttpServer()).get('/api/favorites?includeUnavailable=1').expect(400);
    });
  });

  describe('GET /api/favorites/codes', () => {
    it('answers every favorited code of the signed-in user as { codes }', async () => {
      favorites.findCodes.mockResolvedValue(['B', 'A']);

      await request(app.getHttpServer())
        .get('/api/favorites/codes')
        .expect(200, { codes: ['B', 'A'] });

      expect(favorites.findCodes).toHaveBeenCalledWith(AS_TEST_USER);
    });
  });

  describe('POST /api/favorites', () => {
    it('favorites the auction named by code and answers it', async () => {
      favorites.create.mockResolvedValue(AUCTION);

      await request(app.getHttpServer())
        .post('/api/favorites')
        .send({ code: AUCTION.code })
        .expect(201, AUCTION_JSON);

      expect(favorites.create).toHaveBeenCalledWith(AS_TEST_USER, AUCTION.code);
    });

    it('AR-34: refuses a code longer than a Caixa code can be', async () => {
      await request(app.getHttpServer())
        .post('/api/favorites')
        .send({ code: 'A'.repeat(41) })
        .expect(400);
    });

    it('AR-34: refuses a body without a code, or with another owner id', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/favorites')
        .send({ userId: '64b7f0000000000000000002' })
        .expect(400);

      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect([...response.body.context.fields].sort()).toEqual(['code', 'userId']);
      expect(favorites.create).not.toHaveBeenCalled();
    });
  });
});
