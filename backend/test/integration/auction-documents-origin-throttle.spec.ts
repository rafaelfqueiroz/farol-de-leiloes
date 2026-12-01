// SPEC-005 BR-005-28 (D-65), SC-04: the matrícula link is also limited per client ADDRESS
// (MATRICULA_LINK_ORIGIN_RATE_LIMIT in each MATRICULA_LINK_ORIGIN_RATE_WINDOW_MINUTES; req.ip is the
// real client behind Caddy and the BFF, TRUST_PROXY_HOPS), whatever the accounts behind it. The
// per-account limit is in auction-documents-throttle.spec.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import { FakeCopyStorage } from '../fakes/fake-copy-storage.js';
import { bootApp, getWith } from '../support/matricula-throttle-app.js';
import { useTestDatabase } from '../support/test-database.js';

describe('GET /api/auctions/:code/matricula-link limit per client address (integration)', () => {
  const db = useTestDatabase();
  const storage = new FakeCopyStorage();
  let app: INestApplication;
  let jwt: JwtService;

  beforeAll(async () => {
    ({ app, jwt } = await bootApp(db, storage, { account: 3, origin: 4 }));
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers 429 TOO_MANY_REQUESTS to the fifth account from one address, though none spent its own limit (SC-04, BR-005-28)', async () => {
    const tokens = [21, 22, 23, 24, 25].map((n) =>
      jwt.sign({ sub: `64b7f00000000000000000${n}`, isAdmin: false }),
    );
    for (const token of tokens.slice(0, 4)) await getWith(app, token).expect(200);

    const refused = await getWith(app, tokens[4] as string).expect(429);

    expect(refused.body).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  });
});
