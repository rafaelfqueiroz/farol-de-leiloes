// HTTP-level spec of the list filters' query parsing, through the real Nest + Express stack with
// supertest. Express 5 (Nest 12, #61) replaced the `extended` (qs) query parser with `simple`
// (node:querystring): a repeated key still becomes an array, but bracket syntax no longer nests.
// The query DTOs (auction-query.dto.ts, AR-34) parse lists explicitly (repeated keys or
// comma-separated values), so the app keeps Express 5's default parser; these tests pin that
// contract, and the pagination contract of AR-35.
//
// supertest binds the app to an ephemeral loopback port in this process; nothing leaves the
// machine (TS-01, TS-07). AuctionsService is replaced by a stub: only the arguments the controller
// hands it are under test, and the service has no port yet (TS-03). The app gets main.ts's own
// setup (configureApp): prefix, validation and the error filter.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AuctionsController } from './auctions.controller.js';
import { AuctionsService } from './auctions.service.js';
import { ImportRunService } from './import-runs/import-run.service.js';
import { configureApp } from '../app.setup.js';
import { testConfigService } from '../../test/support/test-env.js';
import { type PageRequest, paginated } from '../common/pagination/paginated.js';
import { Decimal } from '../common/money/money.js';
import { PhaseModality } from './schemas/auction.schema.js';

describe('AuctionsController over HTTP (Express 5 query parsing)', () => {
  const auctions = {
    query: vi.fn(),
    getNeighborhoods: vi.fn(),
    getCities: vi.fn(),
    getPropertyTypes: vi.fn(),
    findByCode: vi.fn(),
  };
  const importRuns = { lastUpdateAt: vi.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      // The routes take ThrottlerGuard (auctions-throttler.spec.ts holds the limit itself).
      imports: [
        ThrottlerModule.forRoot({ throttlers: [{ limit: 1, ttl: 1 }], skipIf: () => true }),
      ],
      controllers: [AuctionsController],
      providers: [
        { provide: AuctionsService, useValue: auctions },
        { provide: ImportRunService, useValue: importRuns },
        { provide: ConfigService, useValue: testConfigService() },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    auctions.query.mockImplementation(async (_filters: unknown, page: PageRequest) =>
      paginated([], 0, page),
    );
    auctions.getNeighborhoods.mockResolvedValue([]);
    auctions.getCities.mockResolvedValue([]);
    auctions.getPropertyTypes.mockResolvedValue([]);
  });

  function lastQueryFilters(): Record<string, unknown> {
    expect(auctions.query).toHaveBeenCalledTimes(1);
    return auctions.query.mock.calls[0]?.[0] as Record<string, unknown>;
  }

  function lastPageRequest(): PageRequest {
    expect(auctions.query).toHaveBeenCalledTimes(1);
    return auctions.query.mock.calls[0]?.[1] as PageRequest;
  }

  describe('GET /api/auctions list filters', () => {
    // Every multi-value filter reaches the service as a list, whichever way it was sent. The text
    // lists take any text (the options lists are what a person picks from); the enum lists only
    // their members.
    const SAMPLES = {
      city: ['A', 'B'],
      neighborhood: ['A', 'B'],
      propertyType: ['A', 'B'],
      modality: ['SFI_AUCTION', 'ONLINE_SALES'],
      paymentMethods: ['FGTS', 'FINANCING'],
    } as const;
    const LISTS = Object.entries(SAMPLES) as [keyof typeof SAMPLES, readonly string[]][];

    it.each(LISTS)('reads a repeated %s key as a list', async (name, [one, two]) => {
      await request(app.getHttpServer())
        .get(`/api/auctions?${name}=${one}&${name}=${two}`)
        .expect(200, { items: [], total: 0, page: 1, pageSize: 20 });

      expect(lastQueryFilters()[name]).toEqual([one, two]);
    });

    it.each(LISTS)(
      'splits a comma-separated %s value and trims each item',
      async (name, [one, two]) => {
        await request(app.getHttpServer())
          .get(`/api/auctions?${name}=${one},%20${two}`)
          .expect(200);

        expect(lastQueryFilters()[name]).toEqual([one, two]);
      },
    );

    it.each(LISTS)('keeps a single %s value as a list of one', async (name, [one]) => {
      await request(app.getHttpServer()).get(`/api/auctions?${name}=${one}`).expect(200);

      expect(lastQueryFilters()[name]).toEqual([one]);
    });

    it('splits the commas of every repeated key too: city=A,B&city=C is three cities', async () => {
      await request(app.getHttpServer()).get('/api/auctions?city=A,B&city=C').expect(200);

      expect(lastQueryFilters().city).toEqual(['A', 'B', 'C']);
    });

    it.each(['%20', '%20%20', ',', 'A,%20', '%CC%81'])(
      'refuses a blank text (city=%s): no text, or one that Caixa form leaves empty, matches nothing',
      async (value) => {
        await request(app.getHttpServer())
          .get(`/api/auctions?city=${value}`)
          .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['city'] } });

        expect(auctions.query).not.toHaveBeenCalled();
      },
    );

    it('refuses a minimum price above the maximum, and accepts equal bounds (BR-005-10)', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions?minPrice=200000&maxPrice=100000')
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['minPrice'] } });
      expect(auctions.query).not.toHaveBeenCalled();

      await request(app.getHttpServer())
        .get('/api/auctions?minPrice=100000.00&maxPrice=100000')
        .expect(200);
      expect(lastQueryFilters().minPrice).toEqual(new Decimal('100000.00'));
    });

    it('decodes percent-encoded values before splitting', async () => {
      // "São Paulo,Santo André" percent-encoded, as URLSearchParams sends it from the frontend.
      await request(app.getHttpServer())
        .get('/api/auctions?city=S%C3%A3o+Paulo%2CSanto+Andr%C3%A9')
        .expect(200);

      expect(lastQueryFilters().city).toEqual(['São Paulo', 'Santo André']);
    });

    it('does not nest bracket keys: the simple parser leaves `city[]` as its own, unknown key', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions?city[]=A&city[]=B')
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['city[]'] } });

      expect(auctions.query).not.toHaveBeenCalled();
    });

    // SC-10: an operator typed as a bracket key never becomes part of a query.
    it.each(['city[$ne]=x', 'state[$ne]=RN', 'minPrice[$gt]=0', 'paymentMethods[$in]=FGTS'])(
      'refuses the operator syntax %s as an unknown key',
      async (pair) => {
        await request(app.getHttpServer()).get(`/api/auctions?${pair}`).expect(400);

        expect(auctions.query).not.toHaveBeenCalled();
      },
    );

    // AR-17: minPrice/maxPrice are prices in reais; a money string reaches the service as a
    // Decimal, never as a float.
    it('turns state, the price bounds and the discount into the service filters, as Decimal', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions?state=rn&minPrice=10&maxPrice=300000.50&minDiscount=39.90')
        .expect(200);

      expect(lastQueryFilters()).toEqual({
        state: 'rn',
        minPrice: new Decimal('10'),
        maxPrice: new Decimal('300000.50'),
        minDiscount: new Decimal('39.90'),
        sort: 'date_asc',
      });
    });

    it('takes the occupancy and the sort asked for', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions?occupancy=UNOCCUPIED&sort=discount_desc')
        .expect(200);

      expect(lastQueryFilters()).toEqual({ occupancy: 'UNOCCUPIED', sort: 'discount_desc' });
    });

    it('sorts by the date, the nearest first, when no sort is asked for (BR-005-12)', async () => {
      await request(app.getHttpServer()).get('/api/auctions').expect(200);

      expect(lastQueryFilters().sort).toBe('date_asc');
    });

    it.each([
      ['state', 'RNN'],
      ['state', 'R'],
      ['state', '1A'],
      ['modality', 'AUCTION'],
      ['paymentMethods', 'CASH'],
      ['paymentMethods', 'FGTS,CASH'],
      ['occupancy', 'MAYBE'],
      ['occupancy', 'occupied'],
      ['sort', 'newest'],
      ['sort', 'price'],
      ['minDiscount', '-1'],
      ['minDiscount', '100.01'],
      ['minDiscount', '101'],
      ['minDiscount', '39.999'],
      ['minDiscount', '1e1'],
      ['minDiscount', '40%'],
      ['minDiscount', '40,5'],
      ['minDiscount', ''],
      ['city', ''],
      ['city', 'A,,B'],
      ['propertyType', 'x'.repeat(101)],
      ['city', 'x'.repeat(101)],
    ])('refuses %s=%s', async (name, value) => {
      await request(app.getHttpServer())
        .get(`/api/auctions?${name}=${encodeURIComponent(value)}`)
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: [name] } });

      expect(auctions.query).not.toHaveBeenCalled();
    });

    it.each(['0', '39.90', '40', '100', '100.00', '0.5'])(
      'accepts minDiscount=%s',
      async (value) => {
        await request(app.getHttpServer()).get(`/api/auctions?minDiscount=${value}`).expect(200);

        expect(lastQueryFilters().minDiscount).toEqual(new Decimal(value));
      },
    );

    it('refuses a repeated minDiscount, occupancy or sort', async () => {
      for (const name of ['minDiscount', 'occupancy', 'sort']) {
        const [a, b] =
          name === 'minDiscount'
            ? ['1', '2']
            : name === 'occupancy'
              ? ['OCCUPIED', 'UNOCCUPIED']
              : ['price_asc', 'price_desc'];
        await request(app.getHttpServer())
          .get(`/api/auctions?${name}=${a}&${name}=${b}`)
          .expect(400, { code: 'VALIDATION_FAILED', context: { fields: [name] } });
      }
    });

    it('takes 30 values of a list and refuses 31, never cutting the list (AR-34)', async () => {
      const values = (count: number) =>
        Array.from({ length: count }, (_, index) => `C${index}`).join(',');

      await request(app.getHttpServer())
        .get(`/api/auctions?city=${values(30)}`)
        .expect(200);
      expect(lastQueryFilters().city).toHaveLength(30);

      auctions.query.mockClear();
      await request(app.getHttpServer())
        .get(`/api/auctions?city=${values(31)}`)
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['city'] } });
      expect(auctions.query).not.toHaveBeenCalled();
    });

    it.each(['lots', '-1', '1e5', '10.505', '1.234,56', '0x10', ''])(
      'refuses minPrice=%s, which is not an amount of reais (MONEY_PATTERN)',
      async (value) => {
        await request(app.getHttpServer())
          .get(`/api/auctions?minPrice=${encodeURIComponent(value)}`)
          .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['minPrice'] } });

        expect(auctions.query).not.toHaveBeenCalled();
      },
    );

    it('refuses a repeated price bound', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions?maxPrice=1&maxPrice=2')
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['maxPrice'] } });
    });
  });

  describe('GET /api/auctions pagination (AR-35)', () => {
    it('defaults to page 1 of 20', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions')
        .expect(200, { items: [], total: 0, page: 1, pageSize: 20 });

      expect(lastPageRequest()).toEqual({ page: 1, pageSize: 20 });
    });

    it('hands the requested page to the service and echoes it in the envelope', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions?page=3&pageSize=100')
        .expect(200, { items: [], total: 0, page: 3, pageSize: 100 });

      expect(lastPageRequest()).toEqual({ page: 3, pageSize: 100 });
      expect(lastQueryFilters()).not.toHaveProperty('page');
    });

    it('maps the service page to auction DTOs', async () => {
      const auction = {
        code: '1444400000001',
        title: 'Casa',
        address: { city: 'Natal', state: 'RN' },
        appraisalPrice: new Decimal('100000'),
        phases: [{ modality: PhaseModality.SFI_AUCTION, minimumPrice: new Decimal('0.125') }],
        currentPhase: { modality: PhaseModality.SFI_AUCTION, minimumPrice: null },
        detailsUrl: null,
        imageUrl: null,
        photoUrls: [],
        matriculaUrl: null,
        hasMatricula: false,
        editalUrl: null,
        description: null,
        fulfilled: false,
        available: true,
        updatedAt: new Date('2026-01-15T12:00:00.000Z'),
        roundStandings: [],
        currentRound: null,
        paymentMethods: null,
        expenseRules: null,
        occupancy: null,
        detailsCollectedAt: null,
        listSeenAt: null,
        documents: {
          edital: { available: false, url: null, retrievedAt: null },
          matricula: { available: false, retrievedAt: null },
        },
      };
      const { roundStandings, listSeenAt, ...exposed } = auction;
      void [roundStandings, listSeenAt];
      auctions.query.mockResolvedValue(paginated([auction], 41, { page: 2, pageSize: 20 }));

      const response = await request(app.getHttpServer()).get('/api/auctions?page=2').expect(200);

      expect(response.body).toEqual({
        items: [
          {
            ...exposed,
            rounds: null, // BR-005-22: unknown, not an empty list
            lastSeenAt: null,
            // AR-17 / AR-19: strings of reais, rounded once at the edge, half-even.
            appraisalPrice: '100000.00',
            phases: [{ modality: 'SFI_AUCTION', minimumPrice: '0.12' }],
            currentPhase: { modality: 'SFI_AUCTION', minimumPrice: null },
            updatedAt: '2026-01-15T12:00:00.000Z',
          },
        ],
        total: 41,
        page: 2,
        pageSize: 20,
      });
    });

    it.each(['101', '0', '-1', '2.5', 'ten'])(
      'refuses pageSize=%s with VALIDATION_FAILED instead of clamping it',
      async (pageSize) => {
        await request(app.getHttpServer())
          .get(`/api/auctions?pageSize=${pageSize}`)
          .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['pageSize'] } });

        expect(auctions.query).not.toHaveBeenCalled();
      },
    );

    // AR-35: the result window (page x pageSize) is capped; a deeper page is refused, never run.
    it.each([
      ['1e18', '20'],
      ['501', '100'],
      ['2501', '20'],
      ['50001', '1'],
    ])('refuses page=%s with pageSize=%s: past the result window', async (page, pageSize) => {
      await request(app.getHttpServer())
        .get(`/api/auctions?page=${page}&pageSize=${pageSize}`)
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['page'] } });

      expect(auctions.query).not.toHaveBeenCalled();
    });

    it.each([
      ['500', '100'],
      ['2500', '20'],
      ['50000', '1'],
    ])('accepts the last page of the window: page=%s pageSize=%s', async (page, pageSize) => {
      await request(app.getHttpServer())
        .get(`/api/auctions?page=${page}&pageSize=${pageSize}`)
        .expect(200);
    });

    it.each(['0', 'first'])('refuses page=%s', async (page) => {
      await request(app.getHttpServer())
        .get(`/api/auctions?page=${page}`)
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['page'] } });
    });

    it('refuses the retired limit and offset parameters', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/auctions?limit=10&offset=20')
        .expect(400);

      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect([...response.body.context.fields].sort()).toEqual(['limit', 'offset']);
    });
  });

  describe('GET /api/auctions/neighborhoods', () => {
    it('reads repeated city keys as the city list', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions/neighborhoods?state=SP&city=A&city=B')
        .expect(200, { neighborhoods: [] });

      expect(auctions.getNeighborhoods).toHaveBeenCalledWith('SP', ['A', 'B']);
    });

    it('splits comma-separated cities', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions/neighborhoods?state=SP&city=A,%20B')
        .expect(200);

      expect(auctions.getNeighborhoods).toHaveBeenCalledWith('SP', ['A', 'B']);
    });

    it('wraps a single city in a list', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions/neighborhoods?state=SP&city=A')
        .expect(200);

      expect(auctions.getNeighborhoods).toHaveBeenCalledWith('SP', ['A']);
    });

    it('answers VALIDATION_FAILED naming the missing city', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions/neighborhoods?state=SP')
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['city'] } });

      expect(auctions.getNeighborhoods).not.toHaveBeenCalled();
    });

    it('names both state and city when neither is given', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions/neighborhoods')
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['state', 'city'] } });
    });
  });

  describe('GET /api/auctions/options (SPEC-005 BR-005-09)', () => {
    it('lists the cities of a state, upper-case or not, and is not read as a property code', async () => {
      auctions.getCities.mockResolvedValue(['NATAL', 'PARNAMIRIM']);

      await request(app.getHttpServer())
        .get('/api/auctions/options/cities?state=rn')
        .expect(200, { cities: ['NATAL', 'PARNAMIRIM'] });

      expect(auctions.getCities).toHaveBeenCalledWith('rn');
      expect(auctions.findByCode).not.toHaveBeenCalled();
    });

    it.each(['', '?state=', '?state=RNN', '?state=RN&state=SP', '?state=RN&x=1'])(
      'refuses the cities options with %s',
      async (query) => {
        await request(app.getHttpServer()).get(`/api/auctions/options/cities${query}`).expect(400);

        expect(auctions.getCities).not.toHaveBeenCalled();
      },
    );

    it('lists the property types, narrowed by state and cities when given', async () => {
      auctions.getPropertyTypes.mockResolvedValue(['Apartamento', 'Casa']);

      await request(app.getHttpServer())
        .get('/api/auctions/options/property-types?state=RN&city=NATAL,PARNAMIRIM')
        .expect(200, { propertyTypes: ['Apartamento', 'Casa'] });
      expect(auctions.getPropertyTypes).toHaveBeenLastCalledWith('RN', ['NATAL', 'PARNAMIRIM']);

      await request(app.getHttpServer()).get('/api/auctions/options/property-types').expect(200);
      expect(auctions.getPropertyTypes).toHaveBeenLastCalledWith(undefined, undefined);
    });

    it('refuses a state that is not a UF and an operator key', async () => {
      await request(app.getHttpServer())
        .get('/api/auctions/options/property-types?state=Rio')
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['state'] } });
      await request(app.getHttpServer())
        .get('/api/auctions/options/property-types?city[$ne]=x')
        .expect(400);

      expect(auctions.getPropertyTypes).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/auctions/:code', () => {
    it('answers AUCTION_NOT_FOUND for an unknown or unavailable auction', async () => {
      auctions.findByCode.mockResolvedValue(null);

      await request(app.getHttpServer())
        .get('/api/auctions/0000000000')
        .expect(404, { code: 'AUCTION_NOT_FOUND', context: {} });
    });
  });

  describe('GET /api/auctions/last-update (SPEC-004 BR-004-24)', () => {
    it('is public, answers the instant the last update finished, and is not read as a property code', async () => {
      importRuns.lastUpdateAt.mockResolvedValue(new Date('2026-11-23T09:12:00.000Z'));

      const response = await request(app.getHttpServer())
        .get('/api/auctions/last-update')
        .expect(200);

      expect(response.body).toEqual({ finishedAt: '2026-11-23T09:12:00.000Z' });
      expect(auctions.findByCode).not.toHaveBeenCalled();
    });

    it('answers null before the first update', async () => {
      importRuns.lastUpdateAt.mockResolvedValue(null);

      const response = await request(app.getHttpServer())
        .get('/api/auctions/last-update')
        .expect(200);

      expect(response.body).toEqual({ finishedAt: null });
    });
  });
});
