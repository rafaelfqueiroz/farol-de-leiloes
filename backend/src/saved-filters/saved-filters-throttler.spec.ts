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
            findPage: vi
              .fn()
              .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20, limit: 10 }),
          },
        },
      ],
    },
    { env: { NODE_ENV: nodeEnv }, user: TEST_USER },
  );
  return app.getHttpServer() as Parameters<typeof request>[0];
}

const switchAlerts = (server: Parameters<typeof request>[0]) =>
  request(server).patch(`/api/saved-filters/${ID}/alerts`).send({ enabled: true });

describe('the alert switch throttling (SC-04)', () => {
  it('is 60 a minute per account', () => {
    expect(SAVED_FILTERS_RATE_LIMIT).toEqual({ limit: 60, ttl: 60_000 });
  });

  it('answers 429 TOO_MANY_REQUESTS past the limit', async () => {
    const server = await boot('development');
    for (let i = 0; i < SAVED_FILTERS_RATE_LIMIT.limit; i += 1)
      await switchAlerts(server).expect(200);

    const response = await switchAlerts(server).expect(429);
    expect(response.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });
  });

  it('does not limit the list', async () => {
    const server = await boot('development');
    for (let i = 0; i < SAVED_FILTERS_RATE_LIMIT.limit + 5; i += 1) {
      await request(server).get('/api/saved-filters').expect(200);
    }
  });

  it('stands down under NODE_ENV=test so unrelated specs share one account', async () => {
    const server = await boot('test');
    for (let i = 0; i < SAVED_FILTERS_RATE_LIMIT.limit + 2; i += 1)
      await switchAlerts(server).expect(200);
  });
});
