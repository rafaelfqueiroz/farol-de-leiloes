// SPEC-005 BR-005-28 (D-65), SC-04, SC-07: the matrícula link is limited per ACCOUNT (the limit is
// MATRICULA_LINK_RATE_LIMIT in each MATRICULA_LINK_RATE_WINDOW_MINUTES) and per client ADDRESS
// (MATRICULA_LINK_ORIGIN_RATE_LIMIT in each MATRICULA_LINK_ORIGIN_RATE_WINDOW_MINUTES; req.ip is
// the real client behind Caddy and the BFF, TRUST_PROXY_HOPS); a request is refused when either is
// spent. The throttler is enabled here (it stands down under NODE_ENV=test), over Testcontainers
// MongoDB and the production guards.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { FakeCopyStorage } from '../fakes/fake-copy-storage.js';
import { bootApp, getWith } from '../support/matricula-throttle-app.js';
import { useTestDatabase } from '../support/test-database.js';

const LIMIT = 3;

describe('GET /api/auctions/:code/matricula-link limit (integration)', () => {
  const db = useTestDatabase();
  const storage = new FakeCopyStorage();
  let app: INestApplication;
  let jwt: JwtService;

  beforeAll(async () => {
    // the address limit is out of the way here; the account limit is what is under test
    ({ app, jwt } = await bootApp(db, storage, { account: LIMIT, origin: 1000 }));
  });

  afterAll(async () => {
    await app.close();
  });

  const get = (token: string) => getWith(app, token);

  it('answers 429 TOO_MANY_REQUESTS past the limit, per account and not per address (SC-04, BR-005-28)', async () => {
    const heavy = jwt.sign({ sub: '64b7f0000000000000000011', isAdmin: false });
    const other = jwt.sign({ sub: '64b7f0000000000000000012', isAdmin: false });
    for (let i = 0; i < LIMIT; i += 1) await get(heavy).expect(200);

    const refused = await get(heavy).expect(429);

    expect(refused.body).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
    // another account, from the very same address, still has its own share
    await get(other).expect(200);
  });

  it('does not count an unconfirmed account’s refusals against its limit (BR-001-04, SC-04)', async () => {
    const id = '64b7f0000000000000000013';
    const unconfirmed = jwt.sign({ sub: id, isAdmin: false, emailVerified: false });
    const confirmed = jwt.sign({ sub: id, isAdmin: false });
    for (let i = 0; i < LIMIT + 2; i += 1) {
      const refused = await get(unconfirmed).expect(403);
      expect(refused.body).toMatchObject({ code: 'EMAIL_VERIFICATION_REQUIRED' });
    }

    // once confirmed, the account still has its whole share
    for (let i = 0; i < LIMIT; i += 1) await get(confirmed).expect(200);
    await get(confirmed).expect(429);
  });

  it('answers 401, not a shared address counter, without a token (SC-07)', async () => {
    await request(app.getHttpServer()).get('/api/auctions/0001/matricula-link').expect(401);
  });
});
