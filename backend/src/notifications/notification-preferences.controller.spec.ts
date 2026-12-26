// HTTP contract of /api/notifications/preferences (TESTING §2, AR-34, AR-36), service stubbed.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import { createHttpApp, TEST_USER } from '../../test/support/http-app.js';
import { testEnv } from '../../test/support/test-env.js';
import { DomainError } from '../common/errors/domain-error.js';
import { NotificationPreferencesController } from './notification-preferences.controller.js';
import { NotificationPreferencesService } from './notification-preferences.service.js';
import {
  NotificationsAccountThrottlerGuard,
  NotificationsThrottlerModule,
} from './notifications-throttler.module.js';

const RESOLVED = [
  {
    eventType: 'PROPERTY_DATE_REMINDER',
    delivery: 'INDIVIDUAL',
    optional: true,
    locked: false,
    channels: [{ channel: 'EMAIL', enabled: true }],
    internal: 'never in the response',
  },
];
const EXPECTED = [
  {
    eventType: 'PROPERTY_DATE_REMINDER',
    delivery: 'INDIVIDUAL',
    optional: true,
    locked: false,
    channels: [{ channel: 'EMAIL', enabled: true }],
  },
];

/** DL-001-02: the credential version of the signed-in session. */
const CREDENTIAL_VERSION = 4;

describe('NotificationPreferencesController over HTTP', () => {
  const service = { list: vi.fn(), update: vi.fn() };
  let app: INestApplication;
  const server = () => app.getHttpServer() as Parameters<typeof request>[0];

  beforeAll(async () => {
    const signedIn = { user: { ...TEST_USER, credentialVersion: CREDENTIAL_VERSION } };
    app = await createHttpApp(
      {
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, validate: () => testEnv() }),
          NotificationsThrottlerModule,
        ],
        controllers: [NotificationPreferencesController],
        providers: [
          NotificationsAccountThrottlerGuard,
          { provide: NotificationPreferencesService, useValue: service },
        ],
      },
      signedIn,
    );
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    service.list.mockReset().mockResolvedValue(RESOLVED);
    service.update.mockReset().mockResolvedValue({ preferences: RESOLVED, cancelledReminders: 3 });
  });

  it('GET answers the mapped list, field by field (AR-36)', async () => {
    const res = await request(server()).get('/api/notifications/preferences').expect(200);
    expect(res.body).toEqual({ preferences: EXPECTED });
  });

  it('PUT passes the changes to the service and answers the list and how many reminders it cancelled', async () => {
    const body = {
      preferences: [{ eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false }],
    };
    const res = await request(server())
      .put('/api/notifications/preferences')
      .send(body)
      .expect(200);
    expect(res.body).toEqual({ preferences: EXPECTED, cancelledReminders: 3 });
    expect(service.update).toHaveBeenCalledWith(
      expect.anything(),
      body.preferences,
      CREDENTIAL_VERSION,
    );
  });

  it.each([
    ['an unknown property', { preferences: [], userId: 'x' }],
    [
      'an unknown property in an item',
      { preferences: [{ eventType: 'A', channel: 'EMAIL', enabled: true, x: 1 }] },
    ],
    [
      'a non-boolean enabled',
      { preferences: [{ eventType: 'A', channel: 'EMAIL', enabled: 'false' }] },
    ],
    [
      'a channel that does not exist',
      { preferences: [{ eventType: 'A', channel: 'FAX', enabled: true }] },
    ],
    ['a missing list', {}],
    [
      'a list past the cap',
      {
        preferences: Array.from({ length: 51 }, () => ({
          eventType: 'A',
          channel: 'EMAIL',
          enabled: true,
        })),
      },
    ],
  ])('PUT refuses %s with 400 VALIDATION_FAILED', async (_name, body) => {
    const res = await request(server())
      .put('/api/notifications/preferences')
      .send(body)
      .expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(service.update).not.toHaveBeenCalled();
  });

  it.each([
    ['NOTIFICATION_EVENT_UNKNOWN'],
    ['NOTIFICATION_EVENT_NOT_OFFERED'],
    ['NOTIFICATION_EVENT_LOCKED'],
    ['NOTIFICATION_CHANNEL_UNAVAILABLE'],
  ] as const)('PUT answers %s as 422', async (code) => {
    service.update.mockRejectedValueOnce(new DomainError(code));
    const res = await request(server())
      .put('/api/notifications/preferences')
      .send({ preferences: [{ eventType: 'A', channel: 'EMAIL', enabled: true }] })
      .expect(422);
    expect(res.body).toEqual({ code, context: {} });
  });
});
