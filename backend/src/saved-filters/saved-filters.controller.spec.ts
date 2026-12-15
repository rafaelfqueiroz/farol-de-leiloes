// HTTP contract of the saved-filter endpoints (TESTING §2): pagination (AR-35) and the nested
// request DTO (AR-34), with SavedFiltersService stubbed and the signed-in user faked.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { SavedFiltersController } from './saved-filters.controller.js';
import { SavedFiltersService } from './saved-filters.service.js';
import { createHttpApp, TEST_USER } from '../../test/support/http-app.js';

// SPEC-002: the controller hands the service the request's AccessContext, built for the signed-in
// user (BR-002-11), never an id from the request.
const AS_TEST_USER = expect.objectContaining({ accountId: TEST_USER.userId });
import { itAnswersPages } from '../../test/support/pagination-contract.js';
import type { SavedFilter } from './interfaces/saved-filter.interface.js';
import { Decimal } from '../common/money/money.js';
import { ConfigModule } from '@nestjs/config';
import { testEnv } from '../../test/support/test-env.js';
import {
  SavedFiltersAccountThrottlerGuard,
  SavedFiltersThrottlerModule,
} from './saved-filters-throttler.module.js';

const FILTER: SavedFilter = {
  _id: '64b7f00000000000000000aa',
  name: 'Natal até 300 mil',
  filters: { state: 'RN', city: ['Natal'], maxPrice: new Decimal('300000') },
  createdAt: new Date('2026-01-15T12:00:00.000Z'),
  alertsEnabled: false,
  alertsEnabledAt: null,
};

describe('SavedFiltersController over HTTP', () => {
  const savedFilters = {
    findPage: vi.fn(),
    create: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
    setAlerts: vi.fn(),
  };
  let app: INestApplication;

  beforeAll(async () => {
    app = await createHttpApp({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv({ NODE_ENV: 'test' }),
        }),
        SavedFiltersThrottlerModule,
      ],
      controllers: [SavedFiltersController],
      providers: [
        SavedFiltersAccountThrottlerGuard,
        { provide: SavedFiltersService, useValue: savedFilters },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /api/saved-filters', () => {
    itAnswersPages({
      app: () => app,
      path: '/api/saved-filters',
      method: savedFilters.findPage,
      pageArg: 1,
      item: FILTER,
      expectedItem: {
        ...FILTER,
        // AR-17: the price bound leaves as a string of reais.
        filters: { state: 'RN', city: ['Natal'], maxPrice: '300000.00' },
        createdAt: '2026-01-15T12:00:00.000Z',
        // SPEC-008 BR-008-14: the alert switch rides on every saved filter
        alertsEnabled: false,
        alertsEnabledAt: null,
      },
      // SPEC-007: the limit rides next to the page fields
      extra: { limit: 10 },
    });

    it('SPEC-007: answers the per-account limit next to the page fields', async () => {
      savedFilters.findPage.mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        limit: 10,
      });

      const response = await request(app.getHttpServer()).get('/api/saved-filters').expect(200);

      expect(response.body).toEqual({ items: [], total: 0, page: 1, pageSize: 20, limit: 10 });
    });
  });

  describe('POST /api/saved-filters', () => {
    it('stores only the known criteria and answers the saved filter', async () => {
      savedFilters.create.mockResolvedValue(FILTER);

      await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: FILTER.name, filters: { state: 'RN', city: ['Natal'], maxPrice: '300000' } })
        .expect(201);

      // AR-17: the money string reaches the service as a Decimal, never a float.
      expect(savedFilters.create).toHaveBeenCalledWith(AS_TEST_USER, FILTER.name, {
        state: 'RN',
        city: ['Natal'],
        maxPrice: new Decimal('300000'),
      });
    });

    // #176: a filter saved with no criteria is a normal save.
    it('#176: saves an empty filters object and answers it as {}', async () => {
      savedFilters.create.mockResolvedValue({ ...FILTER, filters: {} });

      const response = await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: FILTER.name, filters: {} })
        .expect(201);

      expect(response.body.filters).toEqual({});
      expect(savedFilters.create).toHaveBeenLastCalledWith(AS_TEST_USER, FILTER.name, {});
    });

    it('BR-007-09: trims the name and refuses one that is blank once trimmed', async () => {
      savedFilters.create.mockResolvedValue(FILTER);

      await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: '  Natal  ', filters: {} })
        .expect(201);
      expect(savedFilters.create).toHaveBeenLastCalledWith(AS_TEST_USER, 'Natal', {});

      savedFilters.create.mockClear();
      await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: '   ', filters: {} })
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['name'] } });
      expect(savedFilters.create).not.toHaveBeenCalled();
    });

    it('AR-17: refuses a price sent as a JSON number or a pt-BR string', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: 'x', filters: { minPrice: 300000, maxPrice: '300.000,00' } })
        .expect(400);

      expect([...response.body.context.fields].sort()).toEqual([
        'filters.maxPrice',
        'filters.minPrice',
      ]);
      expect(savedFilters.create).not.toHaveBeenCalled();
    });

    it('SC-10 / AR-34: refuses a forged Decimal object as VALIDATION_FAILED, not a 500', async () => {
      savedFilters.create.mockClear();

      await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: 'x', filters: { minPrice: { toStringTag: '[object Decimal]' } } })
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['filters.minPrice'] } });

      expect(savedFilters.create).not.toHaveBeenCalled();
    });

    it('AR-34: validates the nested filters, naming each offending path', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: '', filters: { city: 'Natal', minPrice: 'cheap', $where: '1' } })
        .expect(400);

      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect([...response.body.context.fields].sort()).toEqual(
        ['filters.$where', 'filters.city', 'filters.minPrice', 'name'].sort(),
      );
      expect(savedFilters.create).not.toHaveBeenCalled();
    });

    // SPEC-005 filters and the sort (owner decision on #5; the rules are the search's own).
    const EVERY_FIELD = {
      state: 'sp',
      city: ['Campinas'],
      neighborhood: ['Centro'],
      propertyType: ['Casa'],
      modality: ['SFI_AUCTION', 'ONLINE_SALES'],
      paymentMethods: ['FGTS', 'FINANCING'],
      occupancy: 'UNOCCUPIED',
      minPrice: '50000.00',
      maxPrice: '300000.00',
      minDiscount: '39.90',
      sort: 'discount_desc',
    };

    it('accepts every search filter and the sort, money and discount as Decimal', async () => {
      savedFilters.create.mockClear();
      savedFilters.create.mockResolvedValue(FILTER);

      await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: 'Tudo', filters: EVERY_FIELD })
        .expect(201);

      expect(savedFilters.create).toHaveBeenCalledWith(AS_TEST_USER, 'Tudo', {
        ...EVERY_FIELD,
        minPrice: new Decimal('50000'),
        maxPrice: new Decimal('300000'),
        minDiscount: new Decimal('39.9'),
      });
    });

    it('SC-10 / AR-34: refuses a bad value of each new field, naming it', async () => {
      savedFilters.create.mockClear();
      const response = await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({
          name: 'x',
          filters: {
            state: 'SPX',
            propertyType: [''],
            modality: ['Venda Direta'],
            paymentMethods: ['BARTER'],
            occupancy: 'MAYBE',
            minDiscount: '101',
            sort: 'cheapest',
          },
        })
        .expect(400);

      expect([...response.body.context.fields].sort()).toEqual(
        [
          'filters.minDiscount',
          'filters.modality',
          'filters.occupancy',
          'filters.paymentMethods',
          'filters.propertyType',
          'filters.sort',
          'filters.state',
        ].sort(),
      );
      expect(savedFilters.create).not.toHaveBeenCalled();
    });

    it('SC-10 / BR-007-10: refuses a list text with a comma, which the search would split', async () => {
      savedFilters.create.mockClear();
      const response = await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: 'x', filters: { city: ['A,B'] } })
        .expect(400);

      expect(response.body.context.fields).toContain('filters.city');
      expect(savedFilters.create).not.toHaveBeenCalled();
    });

    it('AR-34: caps every list at 30 values and every text at 100 characters', async () => {
      savedFilters.create.mockClear();
      const response = await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({
          name: 'x',
          filters: {
            city: Array.from({ length: 31 }, (_, i) => `C${i}`),
            neighborhood: ['x'.repeat(101)],
            propertyType: Array.from({ length: 31 }, (_, i) => `T${i}`),
            modality: Array(31).fill('SFI_AUCTION'),
            paymentMethods: Array(31).fill('FGTS'),
          },
        })
        .expect(400);

      expect([...response.body.context.fields].sort()).toEqual(
        [
          'filters.city',
          'filters.modality',
          'filters.neighborhood',
          'filters.paymentMethods',
          'filters.propertyType',
        ].sort(),
      );
      expect(savedFilters.create).not.toHaveBeenCalled();
    });

    it('AR-17 / BR-005-10: refuses a discount as a number and a minimum price above the maximum', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: 'x', filters: { minDiscount: 40, minPrice: '9.00', maxPrice: '5.00' } })
        .expect(400);

      expect([...response.body.context.fields].sort()).toEqual([
        'filters.minDiscount',
        'filters.minPrice',
      ]);
    });

    it('SC-10: refuses an operator-shaped value in any field', async () => {
      savedFilters.create.mockClear();
      const fields = [
        'state',
        'city',
        'neighborhood',
        'propertyType',
        'modality',
        'paymentMethods',
        'occupancy',
        'minPrice',
        'maxPrice',
        'minDiscount',
        'sort',
      ];
      for (const field of fields) {
        for (const operator of [{ $ne: null }, [{ $ne: null }]]) {
          const response = await request(app.getHttpServer())
            .post('/api/saved-filters')
            .send({ name: 'x', filters: { [field]: operator } })
            .expect(400);
          expect(response.body.context.fields).toContain(`filters.${field}`);
        }
      }
      expect(savedFilters.create).not.toHaveBeenCalled();
    });

    it('answers every field, money and discount as strings', async () => {
      savedFilters.findPage.mockResolvedValue({
        items: [
          {
            ...FILTER,
            filters: {
              ...EVERY_FIELD,
              minPrice: new Decimal('50000'),
              maxPrice: new Decimal('300000'),
              minDiscount: new Decimal('39.9'),
            },
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      });

      const response = await request(app.getHttpServer()).get('/api/saved-filters').expect(200);

      expect(response.body.items[0].filters).toEqual({
        ...EVERY_FIELD,
        minPrice: '50000.00',
        maxPrice: '300000.00',
        minDiscount: '39.90',
      });
    });

    it('AR-34: refuses a body without filters', async () => {
      await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name: 'x' })
        .expect(400, { code: 'VALIDATION_FAILED', context: { fields: ['filters'] } });
    });
  });

  describe('PATCH /api/saved-filters/:id (BR-007-11)', () => {
    it('renames and answers the saved filter', async () => {
      savedFilters.rename.mockResolvedValue({ ...FILTER, name: 'Novo nome' });

      const response = await request(app.getHttpServer())
        .patch(`/api/saved-filters/${FILTER._id}`)
        .send({ name: ' Novo nome ' })
        .expect(200);

      expect(response.body).toMatchObject({ _id: FILTER._id, name: 'Novo nome' });
      expect(savedFilters.rename).toHaveBeenCalledWith(AS_TEST_USER, FILTER._id, 'Novo nome');
    });

    it('AR-34: takes the name only, never the criteria or an owner', async () => {
      savedFilters.rename.mockClear();

      const response = await request(app.getHttpServer())
        .patch(`/api/saved-filters/${FILTER._id}`)
        .send({ name: 'x', filters: {}, userId: '64b7f0000000000000000002' })
        .expect(400);

      expect([...response.body.context.fields].sort()).toEqual(['filters', 'userId']);
      expect(savedFilters.rename).not.toHaveBeenCalled();
    });

    it('refuses a missing or blank name', async () => {
      await request(app.getHttpServer())
        .patch(`/api/saved-filters/${FILTER._id}`)
        .send({})
        .expect(400);
      await request(app.getHttpServer())
        .patch(`/api/saved-filters/${FILTER._id}`)
        .send({ name: '  ' })
        .expect(400);
    });
  });

  describe('PATCH /api/saved-filters/:id/alerts (SPEC-008 BR-008-14)', () => {
    const ON_AT = new Date('2026-03-10T12:00:00.000Z');

    it('turns alerts on and answers the saved filter with the switch and its instant', async () => {
      savedFilters.setAlerts.mockResolvedValue({
        ...FILTER,
        alertsEnabled: true,
        alertsEnabledAt: ON_AT,
      });

      const response = await request(app.getHttpServer())
        .patch(`/api/saved-filters/${FILTER._id}/alerts`)
        .send({ enabled: true })
        .expect(200);

      expect(response.body).toMatchObject({
        _id: FILTER._id,
        alertsEnabled: true,
        alertsEnabledAt: '2026-03-10T12:00:00.000Z',
      });
      expect(savedFilters.setAlerts).toHaveBeenCalledWith(AS_TEST_USER, FILTER._id, true);
    });

    it('turns alerts off: the instant is null', async () => {
      savedFilters.setAlerts.mockResolvedValue(FILTER);

      const response = await request(app.getHttpServer())
        .patch(`/api/saved-filters/${FILTER._id}/alerts`)
        .send({ enabled: false })
        .expect(200);

      expect(response.body).toMatchObject({ alertsEnabled: false, alertsEnabledAt: null });
      expect(savedFilters.setAlerts).toHaveBeenLastCalledWith(AS_TEST_USER, FILTER._id, false);
    });

    it('AR-34: takes `enabled` as a boolean and nothing else (no text, no number, no owner, no criteria)', async () => {
      savedFilters.setAlerts.mockClear();

      for (const body of [
        {},
        { enabled: 'true' },
        { enabled: 1 },
        { enabled: null },
        { enabled: { $ne: false } },
      ]) {
        const response = await request(app.getHttpServer())
          .patch(`/api/saved-filters/${FILTER._id}/alerts`)
          .send(body)
          .expect(400);
        expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
      }
      const planted = await request(app.getHttpServer())
        .patch(`/api/saved-filters/${FILTER._id}/alerts`)
        .send({ enabled: true, userId: '64b7f0000000000000000002', filters: {} })
        .expect(400);
      expect([...planted.body.context.fields].sort()).toEqual(['filters', 'userId']);
      expect(savedFilters.setAlerts).not.toHaveBeenCalled();
    });
  });
});
