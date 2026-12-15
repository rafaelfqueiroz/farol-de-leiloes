// Integration: saved filters against a real MongoDB (Testcontainers, TESTING §2) — the rules that
// only the database's unique indexes can keep when requests race: the limit (AR-15), the name
// (BR-007-09), the rename (BR-007-11) and an empty filter set (#176). The SavedFilters service and
// its repository are the real ones; the HTTP cases go through the app's own validation and error
// filter (test/support/http-app.ts) with the signed-in user faked.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { Types } from 'mongoose';
import request from 'supertest';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import businessConfig from '../../src/config/business.config.js';
import { AuctionsService } from '../../src/auctions/auctions.service.js';
import { Clock } from '../../src/common/clock/clock.js';
import { FakeClock } from '../fakes/fake-clock.js';
import { ConfigModule } from '@nestjs/config';
import { testEnv } from '../support/test-env.js';
import {
  SavedFiltersAccountThrottlerGuard,
  SavedFiltersThrottlerModule,
} from '../../src/saved-filters/saved-filters-throttler.module.js';
import { SavedFiltersController } from '../../src/saved-filters/saved-filters.controller.js';
import { SavedFiltersRepository } from '../../src/saved-filters/saved-filters.repository.js';
import { SavedFilterAlertsRepository } from '../../src/saved-filters/saved-filter-alerts.repository.js';
import {
  SavedFilterAlertEntity,
  SavedFilterAlertSchema,
} from '../../src/saved-filters/schemas/saved-filter-alert.schema.js';
import { SavedFiltersService } from '../../src/saved-filters/saved-filters.service.js';
import {
  SavedFilterEntity,
  SavedFilterSchema,
} from '../../src/saved-filters/schemas/saved-filter.schema.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import { createHttpApp, TEST_USER } from '../support/http-app.js';
import { useTestDatabase } from '../support/test-database.js';
import { testBusinessConfig } from '../support/test-env.js';

const LIMIT = 2;

describe('saved filters (integration)', () => {
  const db = useTestDatabase();
  let app: INestApplication;
  let service: SavedFiltersService;
  let model: Model<SavedFilterEntity>;

  const newAccount = async () => anAccessContext(new Types.ObjectId().toHexString());
  const rowsOf = (ctx: { accountId: string }) =>
    model.find({ userId: new Types.ObjectId(ctx.accountId) }).lean();

  beforeAll(async () => {
    applyMongooseDefaults();
    app = await createHttpApp({
      imports: [
        MongooseModule.forRoot(db.uri),
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv({ NODE_ENV: 'test' }),
        }),
        SavedFiltersThrottlerModule, // SC-04: guards the alert switch route of the controller
        MongooseModule.forFeature([
          { name: SavedFilterEntity.name, schema: SavedFilterSchema },
          { name: SavedFilterAlertEntity.name, schema: SavedFilterAlertSchema },
        ]),
      ],
      controllers: [SavedFiltersController],
      providers: [
        SavedFiltersService,
        SavedFiltersRepository,
        SavedFilterAlertsRepository,
        SavedFiltersAccountThrottlerGuard,
        // SPEC-008: the alert switch needs the search and the clock; this spec never turns one on
        { provide: AuctionsService, useValue: {} },
        { provide: Clock, useValue: new FakeClock() },
        {
          provide: businessConfig.KEY,
          useValue: testBusinessConfig({ SAVED_FILTERS_MAX_PER_USER: String(LIMIT) }),
        },
      ],
    });
    service = app.get(SavedFiltersService);
    model = app.get<Model<SavedFilterEntity>>(getModelToken(SavedFilterEntity.name));
    await model.init(); // the unique indexes are what these tests are about
  });

  afterAll(async () => {
    await app.close();
  });

  describe('the limit (AR-15)', () => {
    it('with one place left, two creates at once with different names: exactly one is saved', async () => {
      const ctx = await newAccount();
      await service.create(ctx, 'Primeiro', {});

      const answers = await Promise.allSettled([
        service.create(ctx, 'Segundo', {}),
        service.create(ctx, 'Terceiro', {}),
      ]);

      expect(answers.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
      const refused = answers.filter((a) => a.status === 'rejected');
      expect(refused).toHaveLength(1);
      expect((refused[0] as PromiseRejectedResult).reason).toMatchObject({
        code: 'SAVED_FILTER_LIMIT_REACHED',
        context: { limit: LIMIT },
      });
      expect(await rowsOf(ctx)).toHaveLength(LIMIT);
    });

    it('many creates at once never pass the limit, whatever the interleaving', async () => {
      const ctx = await newAccount();

      const answers = await Promise.allSettled(
        Array.from({ length: 8 }, (_, i) => service.create(ctx, `Filtro ${i}`, {})),
      );

      expect(answers.filter((a) => a.status === 'fulfilled')).toHaveLength(LIMIT);
      const codes = answers.flatMap((a) =>
        a.status === 'rejected' ? [(a.reason as { code: string }).code] : [],
      );
      expect(new Set(codes)).toEqual(new Set(['SAVED_FILTER_LIMIT_REACHED']));
      expect((await rowsOf(ctx)).map((row) => row.slot).sort()).toEqual([1, 2]);
    });

    it('delete then create works at the limit, and the freed place is reused once', async () => {
      const ctx = await newAccount();
      const first = await service.create(ctx, 'A', {});
      await service.create(ctx, 'B', {});
      await expect(service.create(ctx, 'C', {})).rejects.toMatchObject({
        code: 'SAVED_FILTER_LIMIT_REACHED',
      });

      await service.delete(ctx, first._id);
      // a second delete of the same filter frees nothing more
      await expect(service.delete(ctx, first._id)).rejects.toMatchObject({
        code: 'SAVED_FILTER_NOT_FOUND',
      });
      await service.create(ctx, 'C', {});
      await expect(service.create(ctx, 'D', {})).rejects.toMatchObject({
        code: 'SAVED_FILTER_LIMIT_REACHED',
      });

      expect((await rowsOf(ctx)).map((row) => row.name).sort()).toEqual(['B', 'C']);
    });
  });

  describe('the limit when a filter holds a place outside 1..max (AR-15)', () => {
    const seed = (ctx: { accountId: string }, rows: { name: string; slot: number }[]) =>
      model.collection.insertMany(
        rows.map((row) => ({
          userId: new Types.ObjectId(ctx.accountId),
          nameKey: row.name.toLowerCase(),
          ...row,
          filters: {},
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      );
    const raceThree = (ctx: Parameters<SavedFiltersService['create']>[0]) =>
      Promise.allSettled(['X', 'Y', 'Z'].map((name) => service.create(ctx, name, {})));
    const limitRefusals = (answers: PromiseSettledResult<unknown>[]) =>
      answers.filter(
        (a) =>
          a.status === 'rejected' &&
          (a.reason as { code?: string }).code === 'SAVED_FILTER_LIMIT_REACHED',
      );

    it('a filter holding a place above a lowered limit does not let racing creates pass it', async () => {
      const ctx = await newAccount();
      await seed(ctx, [{ name: 'Antigo', slot: LIMIT + 1 }]); // a place the limit no longer has

      const answers = await raceThree(ctx);

      expect(await rowsOf(ctx)).toSatisfy((rows: unknown[]) => rows.length <= LIMIT);
      expect(limitRefusals(answers).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('the name (BR-007-09)', () => {
    it('stores it trimmed and refuses a case and spacing twin as SAVED_FILTER_NAME_TAKEN', async () => {
      const ctx = await newAccount();
      const saved = await service.create(ctx, '  Natal casas ', {});

      expect(saved.name).toBe('Natal casas');
      await expect(service.create(ctx, 'natal casas ', {})).rejects.toMatchObject({
        code: 'SAVED_FILTER_NAME_TAKEN',
      });
      expect(await rowsOf(ctx)).toHaveLength(1);
    });

    it('is per user: another account may use the same name', async () => {
      const [a, b] = [await newAccount(), await newAccount()];
      await service.create(a, 'Natal', {});

      await expect(service.create(b, 'natal', {})).resolves.toMatchObject({ name: 'natal' });
    });

    it('two identical names racing: one is saved, the other answers 409, never a 500', async () => {
      const ctx = await newAccount();

      const answers = await Promise.allSettled([
        service.create(ctx, 'Mesmo nome', {}),
        service.create(ctx, 'mesmo nome', {}),
      ]);

      expect(answers.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
      const refused = answers.find((a) => a.status === 'rejected') as PromiseRejectedResult;
      expect(refused.reason).toMatchObject({ code: 'SAVED_FILTER_NAME_TAKEN' });
      expect(await rowsOf(ctx)).toHaveLength(1);
    });

    it('answers 409 SAVED_FILTER_NAME_TAKEN over HTTP, with no name in the answer (AR-40)', async () => {
      const send = (name: string) =>
        request(app.getHttpServer()).post('/api/saved-filters').send({ name, filters: {} });
      const unique = `Http ${new Types.ObjectId().toHexString()}`;
      await send(unique).expect(201);

      const refused = await send(` ${unique.toUpperCase()}`).expect(409);

      expect(refused.body).toEqual({ code: 'SAVED_FILTER_NAME_TAKEN', context: {} });
      await model.deleteMany({ userId: new Types.ObjectId(TEST_USER.userId) });
    });
  });

  describe('rename (BR-007-11)', () => {
    it('renames, keeping the criteria and the place', async () => {
      const ctx = await newAccount();
      const saved = await service.create(ctx, 'Antes', { state: 'RN' });

      const renamed = await service.rename(ctx, saved._id, '  Depois ');

      expect(renamed).toMatchObject({ _id: saved._id, name: 'Depois', filters: { state: 'RN' } });
      const [row] = await rowsOf(ctx);
      expect(row).toMatchObject({ nameKey: 'depois', slot: 1 });
    });

    it('may change only the case of its own name', async () => {
      const ctx = await newAccount();
      const saved = await service.create(ctx, 'natal', {});

      await expect(service.rename(ctx, saved._id, 'Natal')).resolves.toMatchObject({
        name: 'Natal',
      });
    });

    it('a name another filter of the account holds answers SAVED_FILTER_NAME_TAKEN, and changes nothing', async () => {
      const ctx = await newAccount();
      await service.create(ctx, 'Natal', {});
      const other = await service.create(ctx, 'Recife', {});

      await expect(service.rename(ctx, other._id, ' NATAL')).rejects.toMatchObject({
        code: 'SAVED_FILTER_NAME_TAKEN',
      });

      expect((await rowsOf(ctx)).map((row) => row.name).sort()).toEqual(['Natal', 'Recife']);
    });

    it('two renames to one free name at once: one wins, the other is 409', async () => {
      const ctx = await newAccount();
      const [one, two] = [
        await service.create(ctx, 'Um', {}),
        await service.create(ctx, 'Dois', {}),
      ];

      const answers = await Promise.allSettled([
        service.rename(ctx, one._id, 'Livre'),
        service.rename(ctx, two._id, 'livre'),
      ]);

      expect(answers.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
      expect(
        (answers.find((a) => a.status === 'rejected') as PromiseRejectedResult).reason,
      ).toMatchObject({
        code: 'SAVED_FILTER_NAME_TAKEN',
      });
    });

    it('a missing or malformed id is SAVED_FILTER_NOT_FOUND', async () => {
      const ctx = await newAccount();

      for (const id of [new Types.ObjectId().toHexString(), 'not-an-id']) {
        await expect(service.rename(ctx, id, 'x')).rejects.toMatchObject({
          code: 'SAVED_FILTER_NOT_FOUND',
        });
      }
    });
  });

  describe('the limit in the list (SPEC-007 BR-007-11, AR-43)', () => {
    it('GET answers the configured limit next to the page, empty or full', async () => {
      const empty = await request(app.getHttpServer()).get('/api/saved-filters').expect(200);
      expect(empty.body).toMatchObject({ total: 0, limit: LIMIT });

      for (let n = 0; n < LIMIT; n++) {
        await request(app.getHttpServer())
          .post('/api/saved-filters')
          .send({ name: `Limite ${n}`, filters: {} })
          .expect(201);
      }
      const full = await request(app.getHttpServer()).get('/api/saved-filters').expect(200);
      expect(full.body).toMatchObject({ total: LIMIT, limit: LIMIT });
      await model.deleteMany({ userId: new Types.ObjectId(TEST_USER.userId) });
    });
  });

  describe('#176: a filter saved with no criteria', () => {
    it('POST with filters {} is 201 and answers filters {}, and lists back the same', async () => {
      const name = `Vazio ${new Types.ObjectId().toHexString()}`;

      const created = await request(app.getHttpServer())
        .post('/api/saved-filters')
        .send({ name, filters: {} })
        .expect(201);

      expect(created.body.filters).toEqual({});
      const listed = await request(app.getHttpServer()).get('/api/saved-filters').expect(200);
      const item = (listed.body.items as { name: string; filters: unknown }[]).find(
        (entry) => entry.name === name,
      );
      expect(item?.filters).toEqual({});
      await model.deleteMany({ userId: new Types.ObjectId(TEST_USER.userId) });
    });
  });
});
