// SPEC-005 (the property page) at the HTTP level: `GET /api/auctions/:code` over a real MongoDB
// (Testcontainers), the app's own setup and the production guards, seeded properties and a fake
// clock (TS-06). Every expectation is worked out by hand from the seeds below.
//
// Calendar (Brasília): the day D is 2026-03-10; D 10h00 is 13:00Z. Unless a test moves the clock,
// "now" is D 09h00 (12:00Z).
//
//   code  what                                                                  state
//   P1    SFI, 1º 150.000 ends D 10h00, 2º 120.000,50 ends D+7 10h00; every      collected
//         detail field published (FGTS + FINANCING, 2 expense rules, OCCUPIED,
//         edital copy, private matrícula copy)
//   P2    SFI, last round ends D 10h00 (the 1º ended D-7)                        collected
//   P3    just listed, no details                                                not collected
//   P4    online sale, collected, Caixa published no payment methods, no rules   collected, none
//   P5    left the list a month ago, its only round ended D-30                   unavailable, inactive
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { brasiliaInstant } from '../../src/auctions/domain/import-schedule.js';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { UserEntity } from '../../src/users/schemas/user.schema.js';
import { FavoritesModule } from '../../src/favorites/favorites.module.js';
import { AUTH_TEST_START, createAuthTestApp, type AuthTestApp } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';

const D = '2026-03-10';
const DAY_MS = 24 * 60 * 60 * 1000; // Brasília has no daylight saving time since 2019
const at = (days: number, minutes = 600) =>
  new Date(brasiliaInstant(D, minutes).getTime() + days * DAY_MS);
const NOW = at(0, 540); // D 09h00 Brasília
const money = (value: string) => Types.Decimal128.fromString(value);
const KEY = 'private/auctions/P1/matricula/abcdef0123456789.pdf';

const sfiPhase = (list: string) => ({ modality: 'SFI_AUCTION', minimumPrice: money(list) });

const SEEDS = [
  {
    code: 'P1',
    title: 'Casa em Natal',
    available: true,
    address: { state: 'RN', city: 'NATAL', neighborhood: 'CENTRO' },
    appraisalPrice: money('200000'),
    phases: [sfiPhase('150000')],
    currentPhase: sfiPhase('150000'),
    rounds: [
      { label: '1º Leilão', minimumPrice: money('150000'), date: at(0) },
      { label: '2º Leilão', minimumPrice: money('120000.50'), date: at(7) },
    ],
    occupancy: 'OCCUPIED',
    paymentMethods: ['FGTS', 'FINANCING'],
    expenseRules: [
      { type: 'Condomínio', description: 'Sob responsabilidade do comprador' },
      { type: 'Tributos', description: 'Sob responsabilidade do comprador' },
    ],
    listSeenAt: NOW,
    detailsCollectedAt: at(-1),
    // internal, never in a response. A collection removes it, so a collected property would not
    // hold one in production: it is seeded here only to prove it never leaves (the leak check).
    detailsBaseline: { paymentMethods: ['OWN_RESOURCES'], occupancy: 'UNOCCUPIED' },
    edital: {
      originalUrl: 'https://caixa.example.test/edital.pdf',
      publicUrl: 'https://files.example.test/edital.pdf',
      storageKey: 'auctions/P1/edital/aaaa.pdf',
      mimeType: 'application/pdf',
    },
    matricula: {
      originalUrl: 'https://caixa.example.test/matricula.pdf',
      storageKey: KEY,
      mimeType: 'application/pdf',
    },
    documentVersions: [
      {
        kind: 'EDITAL',
        file: { originalUrl: 'x', mimeType: 'application/pdf' },
        sourceUrl: 'https://caixa.example.test/edital.pdf',
        contentHash: 'aaaa',
        retrievedAt: at(-3),
        checkedAt: at(-3),
        publishedAt: null,
      },
      {
        kind: 'MATRICULA',
        file: { originalUrl: 'x', storageKey: KEY, mimeType: 'application/pdf' },
        sourceUrl: 'https://caixa.example.test/matricula.pdf',
        contentHash: 'bbbb',
        retrievedAt: at(-2),
        checkedAt: at(-2),
        publishedAt: null,
      },
    ],
    updatedAt: at(-1),
  },
  {
    code: 'P2',
    available: true,
    phases: [sfiPhase('100000')],
    currentPhase: sfiPhase('100000'),
    appraisalPrice: money('200000'),
    rounds: [
      { label: '1º Leilão', minimumPrice: money('100000'), date: at(-7) },
      { label: '2º Leilão', minimumPrice: money('80000'), date: at(0) },
    ],
    listSeenAt: NOW,
    detailsCollectedAt: at(-1),
    updatedAt: at(-1),
  },
  {
    code: 'P3',
    available: true,
    phases: [sfiPhase('90000')],
    currentPhase: sfiPhase('90000'),
    appraisalPrice: money('100000'),
    // `occupancy` and `detailsCollectedAt` ABSENT: what the list apply writes for a new property
    // (insertOp). An explicit null is what a refresh writes: P4 and the refresh spec cover it.
    listSeenAt: NOW,
    updatedAt: at(0, 0),
  },
  {
    code: 'P4',
    available: true,
    phases: [{ modality: 'ONLINE_SALES', minimumPrice: money('50000') }],
    currentPhase: { modality: 'ONLINE_SALES', minimumPrice: money('50000') },
    appraisalPrice: money('80000'),
    rounds: [{ label: 'Venda Online', minimumPrice: money('50000'), date: at(3) }],
    occupancy: null, // explicit null, as a refresh writes it
    listSeenAt: NOW,
    detailsCollectedAt: at(-1),
    updatedAt: at(-1),
  },
  {
    code: 'P5',
    title: 'Casa que saiu da lista',
    available: false,
    address: { state: 'RN', city: 'NATAL' },
    appraisalPrice: money('100000'),
    phases: [{ modality: 'ONLINE_SALES', minimumPrice: money('60000') }],
    currentPhase: { modality: 'ONLINE_SALES', minimumPrice: money('60000') },
    rounds: [{ label: 'Venda Online', minimumPrice: money('60000'), date: at(-30) }],
    paymentMethods: ['OWN_RESOURCES'],
    listSeenAt: at(-30),
    detailsCollectedAt: at(-40),
    updatedAt: at(-30),
  },
];

describe('GET /api/auctions/:code: SPEC-005 the property page (integration)', () => {
  const db = useTestDatabase();
  let harness: AuthTestApp;

  const server = () => harness.app.getHttpServer() as Parameters<typeof request>[0];
  const open = (code: string) => request(server()).get(`/api/auctions/${code}`);

  beforeAll(async () => {
    harness = await createAuthTestApp(db, [AuctionsModule, FavoritesModule], {
      IMPORT_ENABLED: 'false',
      SCRAPER_ENABLED: 'false',
      REMINDERS_ENABLED: 'false',
    });
    const model = harness.moduleRef.get<Model<unknown>>(getModelToken(AuctionEntity.name));
    await model.collection.insertMany(SEEDS);
    harness.clock.set(NOW);
  });

  afterAll(async () => {
    await harness.app.close();
  });

  it('opens for a visitor with no token, with the whole page (BR-005-18, BR-005-19)', async () => {
    harness.clock.set(NOW);

    const { body } = await open('P1').expect(200);

    expect(body).toMatchObject({
      code: 'P1',
      active: true,
      appraisalPrice: '200000.00',
      currentMinimumPrice: '150000.00',
      discountPercent: '25.00', // (200000 - 150000) / 200000
      currentPhase: { modality: 'SFI_AUCTION' },
      rounds: [
        {
          label: '1º Leilão',
          minimumPrice: '150000.00',
          date: at(0).toISOString(),
          current: true,
          past: false,
        },
        {
          label: '2º Leilão',
          minimumPrice: '120000.50',
          date: at(7).toISOString(),
          current: false,
          past: false,
        },
      ],
      currentRound: { label: '1º Leilão', date: at(0).toISOString() },
      occupancy: 'OCCUPIED',
      paymentMethods: ['FGTS', 'FINANCING'],
      expenseRules: [
        { type: 'Condomínio', description: 'Sob responsabilidade do comprador' },
        { type: 'Tributos', description: 'Sob responsabilidade do comprador' },
      ],
      detailsCollectedAt: at(-1).toISOString(),
      lastSeenAt: NOW.toISOString(),
      documents: {
        edital: {
          available: true,
          url: 'https://files.example.test/edital.pdf',
          retrievedAt: at(-3).toISOString(),
        },
        matricula: { available: true, retrievedAt: at(-2).toISOString() },
      },
    });
  });

  it('never carries a private URL or storage key (SC-18, SC-25)', async () => {
    const { text } = await open('P1').expect(200);

    expect(text).not.toContain('private/');
    expect(text).not.toContain('storageKey');
    expect(text).not.toContain('caixa.example.test/matricula');
    expect(text).not.toContain('detailsBaseline');
  });

  // The same DTO leaves through the search and the favorites (AR-36).
  it('carries no private URL, storage key or signed link in the search list or the favorites', async () => {
    harness.clock.set(AUTH_TEST_START); // the session must outlive the real clock (createAuthTestApp)
    const registered = await request(server())
      .post('/api/auth/register')
      .send({
        email: 'ana-pagina@example.test',
        password: 'correct horse',
        name: 'Ana Teste',
        acceptTerms: true,
      })
      .expect(201);
    harness.clock.set(NOW);
    const users = harness.moduleRef.get<Model<unknown>>(getModelToken(UserEntity.name), {
      strict: false,
    });
    await users.updateOne({ email: 'ana-pagina@example.test' }, { $set: { emailVerified: true } });
    const token = `Bearer ${registered.body.accessToken as string}`;
    await request(server()).post('/api/favorites').set('Authorization', token).send({ code: 'P1' });

    const search = await request(server()).get('/api/auctions?state=RN&pageSize=100').expect(200);
    const favorites = await request(server()).get('/api/favorites').set('Authorization', token);

    for (const { text } of [search, favorites]) {
      expect(text).toContain('"P1"');
      expect(text).not.toContain('private/');
      expect(text).not.toContain('storageKey');
      expect(text).not.toContain('X-Amz-');
      expect(text).not.toContain('detailsBaseline');
      expect(text).not.toContain('caixa.example.test/matricula');
    }
  });

  it('answers AUCTION_NOT_FOUND for an unknown code (BR-005-24)', async () => {
    await open('NOPE').expect(404, { code: 'AUCTION_NOT_FOUND', context: {} });
  });

  it('opens a property that left the list a month ago with its last known data (BR-005-23)', async () => {
    harness.clock.set(NOW);

    const { body } = await open('P5').expect(200);

    expect(body).toMatchObject({
      code: 'P5',
      title: 'Casa que saiu da lista',
      available: false,
      active: false,
      lastSeenAt: at(-30).toISOString(),
      appraisalPrice: '100000.00',
      paymentMethods: ['OWN_RESOURCES'],
      rounds: [{ label: 'Venda Online', current: false, past: true }],
      currentRound: null,
    });
  });

  describe('the clock decides the round and the flag, with no import (BR-004-13, BR-004-16)', () => {
    it('is active at 09h59 and inactive at 10h00 on the day of its last round', async () => {
      harness.clock.set(at(0, 599));
      const before = await open('P2').expect(200);
      harness.clock.set(at(0, 600));
      const after = await open('P2').expect(200);

      expect(before.body).toMatchObject({ active: true, currentRound: { label: '2º Leilão' } });
      expect(after.body).toMatchObject({ active: false, currentRound: null });
    });

    it('moves to the 2nd round, its price and discount, at the instant the 1st ends', async () => {
      harness.clock.set(at(0, 599));
      const before = await open('P1').expect(200);
      harness.clock.set(at(0, 600));
      const after = await open('P1').expect(200);

      expect(before.body).toMatchObject({
        currentRound: { label: '1º Leilão' },
        currentMinimumPrice: '150000.00',
      });
      expect(after.body).toMatchObject({
        active: true,
        currentRound: { label: '2º Leilão', date: at(7).toISOString() },
        currentMinimumPrice: '120000.50',
        discountPercent: '40.00', // 39.99975 %, to two places (AR-19)
      });
      expect(
        after.body.rounds.map((r: { current: boolean; past: boolean }) => [r.current, r.past]),
      ).toEqual([
        [false, true],
        [true, false],
      ]);
    });
  });

  describe('unknown is not empty (BR-005-20, BR-005-22, BR-005-27)', () => {
    it('answers every detail field null for a property whose details were not collected', async () => {
      harness.clock.set(NOW);

      const { body } = await open('P3').expect(200);

      expect(body).toMatchObject({
        rounds: null,
        currentRound: null,
        paymentMethods: null,
        expenseRules: null,
        occupancy: null,
        detailsCollectedAt: null,
        active: true, // BR-004-15: no rounds is unknown, not over
        currentMinimumPrice: '90000.00', // the list's own price stands
        documents: {
          edital: { available: false, url: null, retrievedAt: null },
          matricula: { available: false, retrievedAt: null },
        },
      });
    });

    it('answers [] for what Caixa did not publish on a collected property, and null for occupancy', async () => {
      harness.clock.set(NOW);

      const { body } = await open('P4').expect(200);

      expect(body).toMatchObject({
        detailsCollectedAt: at(-1).toISOString(),
        paymentMethods: [],
        expenseRules: [],
        occupancy: null,
        rounds: [{ label: 'Venda Online', current: true, past: false }],
      });
    });
  });
});
