// SPEC-005 review (SC-33, SC-04) P2-2: the public search and its three options lists are limited per
// origin, generously: normal browsing and paging never meet it, a script does. The service is a stub;
// the throttler module is the one AuctionsModule imports (its 20 a minute is the matrícula link's
// and is overridden per route here). NODE_ENV is not "test", where the limit is switched off.
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createHttpApp } from '../../test/support/http-app.js';
import { testEnv } from '../../test/support/test-env.js';
import { AuctionsController } from './auctions.controller.js';
import { AuctionsService } from './auctions.service.js';
import { AuctionDocumentsThrottlerModule } from './documents/auction-documents-throttler.module.js';
import { ImportRunService } from './import-runs/import-run.service.js';
import { SEARCH_RATE_LIMIT } from './search-rate-limit.js';

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function boot(nodeEnv: string) {
  const service = {
    query: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
    getCities: vi.fn().mockResolvedValue([]),
    getPropertyTypes: vi.fn().mockResolvedValue([]),
    getNeighborhoods: vi.fn().mockResolvedValue([]),
  };
  app = await createHttpApp(
    {
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv({ NODE_ENV: nodeEnv }),
        }),
        AuctionDocumentsThrottlerModule,
      ],
      controllers: [AuctionsController],
      providers: [
        { provide: AuctionsService, useValue: service },
        { provide: ImportRunService, useValue: { lastUpdateAt: vi.fn() } },
      ],
    },
    { env: { NODE_ENV: nodeEnv } },
  );
  return app.getHttpServer() as Parameters<typeof request>[0];
}

const ROUTES = [
  '/api/auctions',
  '/api/auctions/options/cities?state=RN',
  '/api/auctions/options/property-types',
  '/api/auctions/neighborhoods?state=RN&city=NATAL',
];

describe('search and options throttling (SC-04, SC-33)', () => {
  it('is generous: 300 a minute, far above paging through a catalogue by hand', () => {
    expect(SEARCH_RATE_LIMIT).toEqual({ limit: 300, ttl: 60_000 });
  });

  it.each(ROUTES)(
    'answers 429 TOO_MANY_REQUESTS to the 301st request of one origin to %s',
    async (route) => {
      const server = await boot('development');
      for (let i = 0; i < SEARCH_RATE_LIMIT.limit; i += 1) {
        await request(server).get(route).expect(200);
      }

      const refused = await request(server).get(route).expect(429);

      expect(refused.body).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
    },
  );

  it('counts each route on its own: a busy search does not block the options', async () => {
    const server = await boot('development');
    for (let i = 0; i <= SEARCH_RATE_LIMIT.limit; i += 1) {
      await request(server).get('/api/auctions');
    }

    await request(server).get('/api/auctions').expect(429);
    await request(server).get('/api/auctions/options/cities?state=RN').expect(200);
  });

  it('does not throttle under test, where specs share one loopback address', async () => {
    const server = await boot('test');
    for (let i = 0; i < SEARCH_RATE_LIMIT.limit + 5; i += 1) {
      await request(server).get('/api/auctions').expect(200);
    }
  });
});
