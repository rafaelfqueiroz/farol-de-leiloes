// SPEC-008 BR-008-12, SC-04, SC-07: the public routes of an unsubscribe link: no session, one
// answer's shape each, a limit per link, and one per address for the links that do not open.
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerStorage, type ThrottlerStorageService } from '@nestjs/throttler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createHttpApp } from '../../test/support/http-app.js';
import { testEnv } from '../../test/support/test-env.js';
import {
  UNSUBSCRIBE_LINK_RATE_LIMIT,
  UNSUBSCRIBE_ORIGIN_RATE_LIMIT,
  UnsubscribeThrottlerGuard,
  UnsubscribeThrottlerModule,
} from './unsubscribe-throttler.module.js';
import { sealUnsubscribeToken } from './unsubscribe-token.js';
import { UnsubscribeController } from './unsubscribe.controller.js';
import { UnsubscribeService } from './unsubscribe.service.js';

const KEY = 'current-link-signing-value-for-tests-0001';
const OLD_KEY = 'previous-link-signing-value-for-tests-002';
const ACCOUNT = '64b7f0000000000000000a01';
const HERE = '203.0.113.1';
const THERE = '203.0.113.2';

/** A link that opens: each call gives another one, as each e-mail holds its own. */
const genuine = (key = KEY) => sealUnsubscribeToken(key, ACCOUNT, 'digest');

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function boot(nodeEnv: string) {
  const service = {
    // more than the answer may carry: only the documented fields leave the API (AR-36)
    status: vi.fn().mockResolvedValue({ kind: 'digest', off: true, count: 3, name: 'x' }),
    confirm: vi.fn().mockResolvedValue({ kind: 'digest', name: 'x' }),
    oneClick: vi.fn().mockResolvedValue(undefined),
  };
  const env = {
    NODE_ENV: nodeEnv,
    TRUST_PROXY_HOPS: '1',
    UNSUBSCRIBE_SECRET: KEY,
    UNSUBSCRIBE_PREVIOUS_SECRET: OLD_KEY,
  };
  app = await createHttpApp(
    {
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv(env),
        }),
        UnsubscribeThrottlerModule,
      ],
      controllers: [UnsubscribeController],
      providers: [UnsubscribeThrottlerGuard, { provide: UnsubscribeService, useValue: service }],
    },
    { env },
  );
  const server = app.getHttpServer() as Parameters<typeof request>[0];
  const post = (action: string, token: string, origin = HERE) =>
    request(server)
      .post(`/api/unsubscribe/${action}`)
      .set('X-Forwarded-For', origin)
      .send({ token });
  /** The whole allowance of one address, in links that do not open. */
  const useUpOrigin = async (origin = HERE) => {
    for (let i = 0; i < UNSUBSCRIBE_ORIGIN_RATE_LIMIT.limit; i += 1) {
      await post('one-click', `bad-${i}`, origin).expect(204);
    }
  };
  const { storage } = app.get<ThrottlerStorageService>(ThrottlerStorage);
  return { service, post, server, useUpOrigin, storage };
}

describe('UnsubscribeController', () => {
  it('answers without a session, with the answer of each action', async () => {
    const { post, service } = await boot('test');

    expect((await post('status', 't').expect(200)).body).toEqual({ kind: 'digest', off: true });
    expect((await post('confirm', 't').expect(200)).body).toEqual({ kind: 'digest' });
    expect((await post('one-click', 't').expect(204)).text).toBe('');
    expect(service.oneClick).toHaveBeenCalledWith('t');
  });

  // Owner decision of 2026-12-25: nothing public turns e-mails on.
  it('BR-008-37: has no undo: its only routes are one-click, status and confirm', async () => {
    const { post } = await boot('test');

    await post('undo', genuine()).expect(404);

    const routes = Object.getOwnPropertyNames(UnsubscribeController.prototype).sort();
    expect(routes).toEqual(['confirm', 'constructor', 'oneClick', 'status']);
  });

  it('SC-10: refuses a token that is not a short string', async () => {
    const { post, service } = await boot('test');

    await post('status', 'x'.repeat(513)).expect(400);
    await post('status', '').expect(400);

    expect(service.status).not.toHaveBeenCalled();
  });

  it('SC-04: limits one link, across its actions, and leaves the others working', async () => {
    const { post } = await boot('development');
    const link = genuine();
    for (let i = 0; i < UNSUBSCRIBE_LINK_RATE_LIMIT.limit; i += 1) {
      await post(i % 2 === 0 ? 'status' : 'one-click', link);
    }

    const refused = await post('confirm', link).expect(429);

    expect(refused.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });
    await post('confirm', link, THERE).expect(429);
    await post('confirm', genuine()).expect(200);
  });

  it('SC-04: links that open never use an address’s allowance, however many it posts', async () => {
    const { post, service, useUpOrigin } = await boot('development');
    const links = UNSUBSCRIBE_ORIGIN_RATE_LIMIT.limit + 20;
    for (let i = 0; i < links; i += 1) {
      await post('one-click', i % 2 === 0 ? genuine() : genuine(OLD_KEY)).expect(204);
    }
    expect(service.oneClick).toHaveBeenCalledTimes(links);

    // the whole allowance is still there for what does not open
    await useUpOrigin();
    await post('one-click', 'bad-one-more').expect(429);
  });

  it('SC-04: limits the links that do not open from one address, and not another address', async () => {
    const { post, service, useUpOrigin } = await boot('development');
    await useUpOrigin();

    const refused = await post('one-click', 'bad-one-more').expect(429);

    expect(refused.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });
    await post('status', 'bad-one-more').expect(429);
    await post('confirm', `${genuine().slice(0, -2)}AA`).expect(429);
    expect(service.oneClick).toHaveBeenCalledTimes(UNSUBSCRIBE_ORIGIN_RATE_LIMIT.limit);
    expect(service.status).not.toHaveBeenCalled();
    expect(service.confirm).not.toHaveBeenCalled();
    await post('one-click', 'bad-one-more', THERE).expect(204);
  });

  it('SC-04: a link that opens still works from an address over the limit, up to its own limit', async () => {
    const { post, useUpOrigin } = await boot('development');
    await useUpOrigin();
    await post('one-click', 'bad-one-more').expect(429);
    const link = genuine();

    for (let i = 0; i < UNSUBSCRIBE_LINK_RATE_LIMIT.limit; i += 1) {
      await post('one-click', link).expect(204);
    }

    await post('one-click', link).expect(429);
    await post('confirm', genuine()).expect(200);
    await post('one-click', 'bad-one-more').expect(429);
  });

  it('SC-04: keeps no counter for a link that does not open, only the address’s', async () => {
    const { post, storage } = await boot('development');
    for (let i = 0; i < 50; i += 1) {
      await post('one-click', `bad-${i}`).expect(204);
    }

    expect([...storage.keys()]).toEqual([`unsubscribe-origin-${HERE}`]);
  });

  it('SC-04: a request with no token is counted against its address', async () => {
    const { server, useUpOrigin } = await boot('development');
    await useUpOrigin();

    await request(server)
      .post('/api/unsubscribe/status')
      .set('X-Forwarded-For', HERE)
      .send({ token: 7 })
      .expect(429);
  });

  it('SC-04: counts every address of one IPv6 /64 as one origin, and another /64 as another', async () => {
    const { post } = await boot('development');
    for (let i = 0; i < UNSUBSCRIBE_ORIGIN_RATE_LIMIT.limit; i += 1) {
      await post('one-click', `bad-${i}`, `2001:db8:1:2::${(i + 1).toString(16)}`).expect(204);
    }

    await post('one-click', 'bad-one-more', '2001:db8:1:2:ffff:ffff:ffff:ffff').expect(429);

    await post('one-click', 'bad-one-more', '2001:db8:1:3::1').expect(204);
  });

  it('allows one address 300 links that do not open in 15 minutes, and one link 30 an hour', () => {
    expect(UNSUBSCRIBE_ORIGIN_RATE_LIMIT).toEqual({ limit: 300, ttl: 15 * 60 * 1000 });
    expect(UNSUBSCRIBE_LINK_RATE_LIMIT).toEqual({ limit: 30, ttl: 60 * 60 * 1000 });
  });
});
