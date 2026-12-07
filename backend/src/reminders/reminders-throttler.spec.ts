// SC-04: reminder writes (schedule, change) are limited per ACCOUNT, not per address, like the
// other account write routes.
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import { createHttpApp, TEST_USER } from '../../test/support/http-app.js';
import { testEnv } from '../../test/support/test-env.js';
import { RemindersController } from './reminders.controller.js';
import { RemindersService } from './reminders.service.js';
import {
  REMINDERS_RATE_LIMIT,
  RemindersAccountThrottlerGuard,
  RemindersThrottlerModule,
} from './reminders-throttler.module.js';

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const REMINDER = {
  _id: new Types.ObjectId('64b7f00000000000000000bb'),
  createdAt: new Date('2026-01-15T12:00:00.000Z'),
  auction: null,
};

async function boot(nodeEnv: string, user = TEST_USER) {
  app = await createHttpApp(
    {
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv({ NODE_ENV: nodeEnv }),
        }),
        RemindersThrottlerModule,
      ],
      controllers: [RemindersController],
      providers: [
        RemindersAccountThrottlerGuard,
        {
          provide: RemindersService,
          useValue: {
            create: vi.fn().mockResolvedValue(REMINDER),
            update: vi.fn().mockResolvedValue(REMINDER),
            findOne: vi.fn().mockResolvedValue(REMINDER),
            findPageByUser: vi
              .fn()
              .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
            delete: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    },
    { env: { NODE_ENV: nodeEnv }, user },
  );
  return app.getHttpServer() as Parameters<typeof request>[0];
}

const schedule = (server: Parameters<typeof request>[0]) =>
  request(server)
    .post('/api/reminders')
    .send({ auctionCode: 'A1', roundLabel: '1º Leilão', leadMinutes: 60 });
const change = (server: Parameters<typeof request>[0]) =>
  request(server).patch('/api/reminders/64b7f00000000000000000bb').send({ leadMinutes: 30 });

describe('reminder write routes throttling (SC-04)', () => {
  it('is 60 a minute per account', () => {
    expect(REMINDERS_RATE_LIMIT).toEqual({ limit: 60, ttl: 60_000 });
  });

  it('answers 429 TOO_MANY_REQUESTS past the limit, one counter across POST and PATCH', async () => {
    const server = await boot('development');
    for (let i = 0; i < REMINDERS_RATE_LIMIT.limit - 1; i += 1) await schedule(server).expect(201);
    await change(server).expect(200); // the last one allowed, on the other route

    const response = await schedule(server).expect(429);
    expect(response.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });
    await change(server).expect(429);
  });

  it('counts accounts apart: one app, one address, two accounts', async () => {
    // One app (one storage, one address): the account is read from a header by the harness.
    const other = { ...TEST_USER, userId: '64b7f0000000000000000002' };
    app = await createHttpApp(
      {
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            ignoreEnvFile: true,
            validate: () => testEnv({ NODE_ENV: 'development' }),
          }),
          RemindersThrottlerModule,
        ],
        controllers: [RemindersController],
        providers: [
          RemindersAccountThrottlerGuard,
          { provide: RemindersService, useValue: { create: vi.fn().mockResolvedValue(REMINDER) } },
        ],
      },
      {
        env: { NODE_ENV: 'development' },
        userOf: (req) => (req.headers['x-test-account'] === 'other' ? other : TEST_USER),
      },
    );
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const as = (account: string) => schedule(server).set('x-test-account', account);
    for (let i = 0; i < REMINDERS_RATE_LIMIT.limit; i += 1) await as('first').expect(201);
    await as('first').expect(429);

    await as('other').expect(201);
    await as('first').expect(429);
  });

  it('does not limit the reads or the delete', async () => {
    const server = await boot('development');
    for (let i = 0; i < REMINDERS_RATE_LIMIT.limit + 5; i += 1) {
      await request(server).get('/api/reminders').expect(200);
      await request(server).get('/api/reminders/64b7f00000000000000000bb').expect(200);
    }
    await request(server).delete('/api/reminders/64b7f00000000000000000bb').expect(204);
  });

  it('stands down under NODE_ENV=test so unrelated specs share one account', async () => {
    const server = await boot('test');
    for (let i = 0; i < REMINDERS_RATE_LIMIT.limit + 2; i += 1) await schedule(server).expect(201);
  });
});
