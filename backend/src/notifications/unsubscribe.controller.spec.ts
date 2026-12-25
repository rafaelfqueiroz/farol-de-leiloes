// SPEC-008 BR-008-12, SC-04, SC-07: the public routes of an unsubscribe link: no session, one
// answer's shape each, and limits per address and per link.
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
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
import { UnsubscribeController } from './unsubscribe.controller.js';
import { UnsubscribeService } from './unsubscribe.service.js';

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function boot(nodeEnv: string) {
  const service = {
    // more than the answer may carry: only the documented fields leave the API (AR-36)
    status: vi
      .fn()
      .mockResolvedValue({ kind: 'digest', off: true, undoable: true, count: 3, name: 'x' }),
    confirm: vi.fn().mockResolvedValue({ kind: 'digest', undoable: true }),
    undo: vi.fn().mockResolvedValue({ kind: 'digest', off: false }),
    oneClick: vi.fn().mockResolvedValue(undefined),
  };
  app = await createHttpApp(
    {
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv({ NODE_ENV: nodeEnv, TRUST_PROXY_HOPS: '1' }),
        }),
        UnsubscribeThrottlerModule,
      ],
      controllers: [UnsubscribeController],
      providers: [UnsubscribeThrottlerGuard, { provide: UnsubscribeService, useValue: service }],
    },
    { env: { NODE_ENV: nodeEnv, TRUST_PROXY_HOPS: '1' } },
  );
  const server = app.getHttpServer() as Parameters<typeof request>[0];
  const post = (action: string, token: string, origin = '203.0.113.1') =>
    request(server)
      .post(`/api/unsubscribe/${action}`)
      .set('X-Forwarded-For', origin)
      .send({ token });
  return { service, post };
}

describe('UnsubscribeController', () => {
  it('answers without a session, with the answer of each action', async () => {
    const { post, service } = await boot('test');

    expect((await post('status', 't').expect(200)).body).toEqual({
      kind: 'digest',
      off: true,
      undoable: true,
    });
    expect((await post('confirm', 't').expect(200)).body).toEqual({
      kind: 'digest',
      undoable: true,
    });
    expect((await post('undo', 't').expect(200)).body).toEqual({ kind: 'digest', off: false });
    expect((await post('one-click', 't').expect(204)).text).toBe('');
    expect(service.oneClick).toHaveBeenCalledWith('t');
  });

  it('SC-10: refuses a token that is not a short string', async () => {
    const { post, service } = await boot('test');

    await post('status', 'x'.repeat(513)).expect(400);
    await post('status', '').expect(400);

    expect(service.status).not.toHaveBeenCalled();
  });

  it('SC-04: limits one link, across its actions, and leaves the others working', async () => {
    const { post } = await boot('development');
    for (let i = 0; i < UNSUBSCRIBE_LINK_RATE_LIMIT.limit; i += 1) {
      await post(i % 2 === 0 ? 'status' : 'one-click', 'one-link');
    }

    const refused = await post('confirm', 'one-link').expect(429);

    expect(refused.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });
    await post('confirm', 'another-link').expect(200);
  });

  it('SC-04: limits one address whatever links it posts, and not another address', async () => {
    const { post, service } = await boot('development');
    for (let i = 0; i < UNSUBSCRIBE_ORIGIN_RATE_LIMIT.limit; i += 1) {
      await post('one-click', `link-${i}`).expect(204);
    }

    await post('one-click', 'one-more').expect(429);

    expect(service.oneClick).toHaveBeenCalledTimes(UNSUBSCRIBE_ORIGIN_RATE_LIMIT.limit);
    await post('one-click', 'one-more', '203.0.113.2').expect(204);
  });

  it('SC-04: counts every address of one IPv6 /64 as one origin, and another /64 as another', async () => {
    const { post } = await boot('development');
    for (let i = 0; i < UNSUBSCRIBE_ORIGIN_RATE_LIMIT.limit; i += 1) {
      await post('one-click', `link-${i}`, `2001:db8:1:2::${(i + 1).toString(16)}`).expect(204);
    }

    await post('one-click', 'one-more', '2001:db8:1:2:ffff:ffff:ffff:ffff').expect(429);

    await post('one-click', 'one-more', '2001:db8:1:3::1').expect(204);
  });

  it('allows a mail provider far more than a person: 300 in 15 minutes from one address', () => {
    expect(UNSUBSCRIBE_ORIGIN_RATE_LIMIT).toEqual({ limit: 300, ttl: 15 * 60 * 1000 });
    expect(UNSUBSCRIBE_LINK_RATE_LIMIT).toEqual({ limit: 30, ttl: 60 * 60 * 1000 });
  });
});
