// SPEC-005 BR-005-21, BR-005-28, SC-18: no response of any auction-serving endpoint carries a
// matrícula URL. A legacy copy (copied before the private-bucket rule: a public-bucket URL, or only
// Caixa's own link) is not linked by the API; the property says "withheld", and only a private copy is
// "available" (its link is issued per request by `matricula-link`). Real MongoDB (Testcontainers),
// the app's own setup, invented records on `.test` hosts (TS-27).
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { brasiliaInstant } from '../../src/auctions/domain/import-schedule.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { FavoritesModule } from '../../src/favorites/favorites.module.js';
import { UserEntity } from '../../src/users/schemas/user.schema.js';
import { AUTH_TEST_START, createAuthTestApp, type AuthTestApp } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';

const NOW = brasiliaInstant('2026-03-10', 540);
const LATER = brasiliaInstant('2026-03-20', 600);
const money = (value: string) => Types.Decimal128.fromString(value);

// The strings that must never appear in a body, whatever the endpoint.
const LEGACY_PUBLIC_URL = 'https://files.legacy-public.test/legacy/matricula-aaaa.pdf';
const LEGACY_PUBLIC_ORIGINAL = 'https://caixa-origin-a.test/matricula/aaaa.pdf';
const CAIXA_ONLY_URL = 'https://caixa-origin-b.test/matricula/bbbb.pdf';
const PRIVATE_ORIGINAL = 'https://caixa-origin-c.test/matricula/cccc.pdf';
const FORBIDDEN = [
  LEGACY_PUBLIC_URL,
  LEGACY_PUBLIC_ORIGINAL,
  CAIXA_ONLY_URL,
  PRIVATE_ORIGINAL,
  'legacy-public.test',
  'caixa-origin-',
  'matricula-aaaa',
  'private/',
  'storageKey',
  'matriculaUrl',
  'hasMatricula',
];

const phase = { modality: 'SFI_AUCTION', minimumPrice: money('100000') };
const base = (code: string) => ({
  code,
  title: `Casa ${code}`,
  available: true,
  address: { state: 'RN', city: 'NATAL' },
  appraisalPrice: money('200000'),
  phases: [phase],
  currentPhase: phase,
  rounds: [{ label: '1º Leilão', minimumPrice: money('100000'), date: LATER }],
  listSeenAt: NOW,
  detailsCollectedAt: NOW,
  updatedAt: NOW,
});

const SEEDS = [
  {
    ...base('L1'), // a legacy copy in the public bucket
    matricula: {
      originalUrl: LEGACY_PUBLIC_ORIGINAL,
      storageKey: 'documents/L1/matricula-aaaa.pdf',
      publicUrl: LEGACY_PUBLIC_URL,
      mimeType: 'application/pdf',
    },
  },
  {
    ...base('L2'), // only Caixa's own link
    matricula: { originalUrl: CAIXA_ONLY_URL, mimeType: 'application/pdf' },
  },
  {
    ...base('L3'), // a private copy
    matricula: {
      originalUrl: PRIVATE_ORIGINAL,
      storageKey: 'private/auctions/L3/matricula/dddd.pdf',
      mimeType: 'application/pdf',
    },
  },
  base('L4'), // no matrícula at all
];

describe('no matrícula URL in any response (integration)', () => {
  const db = useTestDatabase();
  let harness: AuthTestApp;
  let token: string;

  const server = () => harness.app.getHttpServer() as Parameters<typeof request>[0];

  beforeAll(async () => {
    harness = await createAuthTestApp(db, [AuctionsModule, FavoritesModule], {
      IMPORT_ENABLED: 'false',
      SCRAPER_ENABLED: 'false',
      REMINDERS_ENABLED: 'false',
    });
    const model = harness.moduleRef.get<Model<unknown>>(getModelToken(AuctionEntity.name));
    await model.collection.insertMany(SEEDS);
    harness.clock.set(AUTH_TEST_START); // the session must outlive the real clock
    const registered = await request(server())
      .post('/api/auth/register')
      .send({
        email: 'ana-matricula@example.test',
        password: 'correct horse',
        name: 'Ana Teste',
        acceptTerms: true,
      })
      .expect(201);
    const users = harness.moduleRef.get<Model<unknown>>(getModelToken(UserEntity.name), {
      strict: false,
    });
    await users.updateOne(
      { email: 'ana-matricula@example.test' },
      { $set: { emailVerified: true } },
    );
    token = `Bearer ${registered.body.accessToken as string}`;
    harness.clock.set(NOW);
    for (const code of ['L1', 'L2', 'L3', 'L4']) {
      await request(server()).post('/api/favorites').set('Authorization', token).send({ code });
    }
  });

  afterAll(async () => {
    await harness.app.close();
  });

  const expectNoUrl = (text: string) => {
    for (const forbidden of FORBIDDEN) expect(text).not.toContain(forbidden);
  };
  const matriculaOf = (item: { documents: { matricula: unknown } }) => item.documents.matricula;
  const STATES = {
    L1: { available: false, withheld: true },
    L2: { available: false, withheld: true },
    L3: { available: true, withheld: false },
    L4: { available: false, withheld: false },
  };

  it.each(Object.entries(STATES))(
    'the property page of %s carries no URL and says %j',
    async (code, state) => {
      const { text, body } = await request(server()).get(`/api/auctions/${code}`).expect(200);

      expectNoUrl(text);
      expect(matriculaOf(body)).toMatchObject(state);
    },
  );

  it('the search list carries no URL and the right state for each property', async () => {
    const { text, body } = await request(server())
      .get('/api/auctions?state=RN&pageSize=100')
      .expect(200);

    expectNoUrl(text);
    const items = body.items as { code: string; documents: { matricula: unknown } }[];
    expect(items.map((item) => item.code).sort()).toEqual(['L1', 'L2', 'L3', 'L4']);
    for (const item of items) {
      expect(matriculaOf(item)).toMatchObject(STATES[item.code as keyof typeof STATES]);
    }
  });

  it('the favorites list, plain and with the unavailable ones, carries no URL', async () => {
    const plain = await request(server()).get('/api/favorites').set('Authorization', token);
    const full = await request(server())
      .get('/api/favorites?includeUnavailable=true')
      .set('Authorization', token);

    for (const response of [plain, full]) {
      expect(response.status).toBe(200);
      expectNoUrl(response.text);
      expect(response.text).toContain('"L1"');
    }
    const states = (
      full.body.items as { auction: { code: string; documents: { matricula: unknown } } }[]
    ).map(({ auction }) => [auction.code, matriculaOf(auction)]);
    expect(Object.fromEntries(states)).toMatchObject({
      L1: STATES.L1,
      L2: STATES.L2,
      L3: STATES.L3,
    });
  });

  it('the matrícula link is refused, with the not-found answer, for a legacy copy (SC-18)', async () => {
    for (const code of ['L1', 'L2', 'L4']) {
      const response = await request(server())
        .get(`/api/auctions/${code}/matricula-link`)
        .set('Authorization', token);
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'AUCTION_NOT_FOUND' });
      expectNoUrl(response.text);
    }
  });
});
