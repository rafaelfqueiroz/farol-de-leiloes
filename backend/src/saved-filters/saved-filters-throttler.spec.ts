// SC-04: the alert switch (it reads the catalogue to baseline) is limited per ACCOUNT, not per
// address, like the other account write routes; the rest of the module is not.
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createHttpApp, TEST_USER } from '../../test/support/http-app.js';
import { testEnv } from '../../test/support/test-env.js';
import { SavedFiltersController } from './saved-filters.controller.js';
import { SavedFiltersService } from './saved-filters.service.js';
import {
  SAVED_FILTER_ALERTS_RATE_LIMIT,
  SAVED_FILTERS_RATE_LIMIT,
  SavedFiltersAccountThrottlerGuard,
  SavedFiltersThrottlerModule,
} from './saved-filters-throttler.module.js';

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const ID = '64b7f00000000000000000aa';
const FILTER = {
  _id: ID,
  name: 'Natal',
  filters: {},
  createdAt: new Date('2026-01-15T12:00:00.000Z'),
  alertsEnabled: true,
  alertsEnabledAt: new Date('2026-01-15T12:00:00.000Z'),
};

async function boot(nodeEnv: string) {
  app = await createHttpApp(
    {
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv({ NODE_ENV: nodeEnv }),
        }),
        SavedFiltersThrottlerModule,
      ],
      controllers: [SavedFiltersController],
      providers: [
        SavedFiltersAccountThrottlerGuard,
        {
          provide: SavedFiltersService,
          useValue: {
            setAlerts: vi.fn().mockResolvedValue(FILTER),
            rename: vi.fn().mockResolvedValue(FILTER),
            findPage: vi
              .fn()
              .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20, limit: 10 }),
          },
        },
      ],
    },
    {
      env: { NODE_ENV: nodeEnv },
      userOf: (req) =>
        req.headers['x-test-account'] === 'other'
          ? { ...TEST_USER, userId: '64b7f0000000000000000002' }
          : TEST_USER,
    },
  );
  return app.getHttpServer() as Parameters<typeof request>[0];
}

const switchAlerts = (server: Parameters<typeof request>[0]) =>
  request(server).patch(`/api/saved-filters/${ID}/alerts`).send({ enabled: true });

describe('the alert switch throttling (SC-04)', () => {
  it('is 10 a minute per account, far below the module default of 60', () => {
    expect(SAVED_FILTER_ALERTS_RATE_LIMIT).toEqual({ limit: 10, ttl: 60_000 });
    expect(SAVED_FILTERS_RATE_LIMIT).toEqual({ limit: 60, ttl: 60_000 });
  });

  it('answers 429 TOO_MANY_REQUESTS on the 11th alternating switch in one window', async () => {
    const server = await boot('development');
    for (let i = 0; i < SAVED_FILTER_ALERTS_RATE_LIMIT.limit; i += 1) {
      await request(server)
        .patch(`/api/saved-filters/${ID}/alerts`)
        .send({ enabled: i % 2 === 0 })
        .expect(200);
    }

    const response = await switchAlerts(server).expect(429);
    expect(response.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });
  });

  it('still lets the same account rename after the alert limit is spent', async () => {
    const server = await boot('development');
    for (let i = 0; i < SAVED_FILTER_ALERTS_RATE_LIMIT.limit; i += 1)
      await switchAlerts(server).expect(200);
    await switchAlerts(server).expect(429);

    await request(server).patch(`/api/saved-filters/${ID}`).send({ name: 'Outro' }).expect(200);
  });

  it('does not throttle another account because of the first one', async () => {
    const server = await boot('development');
    for (let i = 0; i < SAVED_FILTER_ALERTS_RATE_LIMIT.limit; i += 1)
      await switchAlerts(server).expect(200);
    await switchAlerts(server).expect(429);

    await switchAlerts(server).set('x-test-account', 'other').expect(200);
  });

  it('does not limit the list', async () => {
    const server = await boot('development');
    for (let i = 0; i < SAVED_FILTERS_RATE_LIMIT.limit + 5; i += 1) {
      await request(server).get('/api/saved-filters').expect(200);
    }
  });

  it('stands down under NODE_ENV=test so unrelated specs share one account', async () => {
    const server = await boot('test');
    for (let i = 0; i < SAVED_FILTER_ALERTS_RATE_LIMIT.limit + 2; i += 1)
      await switchAlerts(server).expect(200);
  });
});
