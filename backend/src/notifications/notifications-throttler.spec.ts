// SC-04: preference writes are limited per ACCOUNT; reads are not.
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createHttpApp, TEST_USER } from '../../test/support/http-app.js';
import { testEnv } from '../../test/support/test-env.js';
import { NotificationPreferencesController } from './notification-preferences.controller.js';
import { NotificationPreferencesService } from './notification-preferences.service.js';
import {
  NOTIFICATIONS_RATE_LIMIT,
  NotificationsAccountThrottlerGuard,
  NotificationsThrottlerModule,
} from './notifications-throttler.module.js';

let app: INestApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function boot(nodeEnv: string) {
  app = await createHttpApp(
    {
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv({ NODE_ENV: nodeEnv }),
        }),
        NotificationsThrottlerModule,
      ],
      controllers: [NotificationPreferencesController],
      providers: [
        NotificationsAccountThrottlerGuard,
        {
          provide: NotificationPreferencesService,
          useValue: {
            list: vi.fn().mockResolvedValue([]),
            update: vi.fn().mockResolvedValue({ preferences: [], cancelledReminders: 0 }),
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
const put = (server: Parameters<typeof request>[0], account = 'first') =>
  request(server)
    .put('/api/notifications/preferences')
    .set('x-test-account', account)
    .send({ preferences: [] });

describe('preference writes throttling (SC-04)', () => {
  it('is 30 a minute per account', () => {
    expect(NOTIFICATIONS_RATE_LIMIT).toEqual({ limit: 30, ttl: 60_000 });
  });

  it('answers 429 past the limit, counts accounts apart and does not limit reads', async () => {
    const server = await boot('development');
    for (let i = 0; i < NOTIFICATIONS_RATE_LIMIT.limit; i += 1) await put(server).expect(200);
    const refused = await put(server).expect(429);
    expect(refused.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });

    await put(server, 'other').expect(200);
    await request(server).get('/api/notifications/preferences').expect(200);
  });

  it('stands down under NODE_ENV=test', async () => {
    const server = await boot('test');
    for (let i = 0; i < NOTIFICATIONS_RATE_LIMIT.limit + 2; i += 1) await put(server).expect(200);
  });
});
