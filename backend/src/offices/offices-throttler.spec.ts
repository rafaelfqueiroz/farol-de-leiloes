// SC-04: renaming the office, asking a colleague to take it over, and the other writes about its people
// are limited per ACCOUNT, not per address, like the other account write routes, in three counters; the
// reads are not limited.
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createHttpApp, TEST_USER } from '../../test/support/http-app.js';
import { testEnv } from '../../test/support/test-env.js';
import { OfficeOwnershipService } from './office-ownership.service.js';
import { OfficesController } from './offices.controller.js';
import { OfficesService } from './offices.service.js';
import {
  OfficeMembersThrottlerGuard,
  OfficeOwnerRequestThrottlerGuard,
  OfficeRenameThrottlerGuard,
  OfficesThrottlerModule,
} from './offices-throttler.module.js';

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const ID = '64b7f00000000000000000aa';
const OFFICE = {
  id: '64b7f00000000000000000bb',
  name: 'Azul Assessoria',
  role: 'owner',
  memberSince: new Date('2026-01-15T12:00:00.000Z'),
  ownerName: 'Ana Ficticia',
  ownerRequest: null,
};
const REFUSED = { code: 'TOO_MANY_REQUESTS', context: {} };
type Server = Parameters<typeof request>[0];

async function boot(nodeEnv: string): Promise<Server> {
  app = await createHttpApp(
    {
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv({ NODE_ENV: nodeEnv }),
        }),
        OfficesThrottlerModule,
      ],
      controllers: [OfficesController],
      providers: [
        OfficeMembersThrottlerGuard,
        OfficeOwnerRequestThrottlerGuard,
        OfficeRenameThrottlerGuard,
        {
          provide: OfficeOwnershipService,
          useValue: Object.fromEntries(
            ['request', 'cancel', 'dismiss', 'accept', 'decline'].map((name) => [
              name,
              vi.fn().mockResolvedValue(undefined),
            ]),
          ),
        },
        {
          provide: OfficesService,
          useValue: {
            view: vi.fn().mockResolvedValue(OFFICE),
            rename: vi.fn().mockResolvedValue(OFFICE),
            removeMember: vi.fn().mockResolvedValue(undefined),
            leave: vi.fn().mockResolvedValue(undefined),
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
  return app.getHttpServer() as Server;
}

const rename = (server: Server) => request(server).patch('/api/office').send({ name: 'Verde' });
const remove = (server: Server) => request(server).delete(`/api/office/members/${ID}`);
const leave = (server: Server) => request(server).post('/api/office/leave');
const ask = (server: Server) =>
  request(server).post('/api/office/owner-request').send({ memberId: ID });
const cancel = (server: Server) => request(server).delete('/api/office/owner-request');
const answerWith = (server: Server, step: 'accept' | 'decline' | 'dismiss') =>
  request(server).post(`/api/office/owner-request/${step}`);

describe('the office throttling (SC-04)', () => {
  it('answers 429 TOO_MANY_REQUESTS to the 11th rename of one account', async () => {
    const server = await boot('development');
    for (let i = 0; i < 10; i += 1) await rename(server).expect(200);

    expect((await rename(server).expect(429)).body).toEqual(REFUSED);
    // Another account is not limited by this one.
    await rename(server).set('x-test-account', 'other').expect(200);
  });

  it('answers 429 to the 31st removal or leaving, counted together', async () => {
    const server = await boot('development');
    for (let i = 0; i < 15; i += 1) {
      await remove(server).expect(204);
      await leave(server).expect(204);
    }

    expect((await remove(server).expect(429)).body).toEqual(REFUSED);
    expect((await leave(server).expect(429)).body).toEqual(REFUSED);
    await remove(server).set('x-test-account', 'other').expect(204);
  });

  it('answers 429 to the 11th request to take the office over', async () => {
    const server = await boot('development');
    for (let i = 0; i < 10; i += 1) await ask(server).expect(200);

    expect((await ask(server).expect(429)).body).toEqual(REFUSED);
    await ask(server).set('x-test-account', 'other').expect(200);
  });

  it('cancelling, dismissing and answering it count with the removals and leavings', async () => {
    const server = await boot('development');
    for (let i = 0; i < 6; i += 1) {
      await cancel(server).expect(204);
      for (const step of ['accept', 'decline', 'dismiss'] as const) {
        await answerWith(server, step).expect(204);
      }
      await remove(server).expect(204);
    }

    expect((await cancel(server).expect(429)).body).toEqual(REFUSED);
    for (const step of ['accept', 'decline', 'dismiss'] as const) {
      expect((await answerWith(server, step).expect(429)).body).toEqual(REFUSED);
    }
  });

  it('the three counters are apart', async () => {
    const server = await boot('development');
    for (let i = 0; i < 10; i += 1) await rename(server).expect(200);
    await rename(server).expect(429);
    for (let i = 0; i < 10; i += 1) await ask(server).expect(200);
    await ask(server).expect(429);

    for (let i = 0; i < 30; i += 1) await remove(server).expect(204);
    await remove(server).expect(429);
  });

  it('the renames and the requests count for an hour, the changes of members for a minute', async () => {
    const server = await boot('development');

    expect((await rename(server).expect(200)).headers['x-ratelimit-reset']).toBe('3600');
    expect((await ask(server).expect(200)).headers['x-ratelimit-reset']).toBe('3600');
    expect((await remove(server).expect(204)).headers['x-ratelimit-reset']).toBe('60');
  });

  it('does not limit the reads', async () => {
    const server = await boot('development');
    for (let i = 0; i < 35; i += 1) await request(server).get('/api/office').expect(200);
  });

  it('stands down under NODE_ENV=test so unrelated specs share one account', async () => {
    const server = await boot('test');
    for (let i = 0; i < 12; i += 1) await rename(server).expect(200);
    for (let i = 0; i < 32; i += 1) await remove(server).expect(204);
  });
});
