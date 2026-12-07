// SPEC-005 (public search) at the HTTP level: `GET /api/auctions` and the options lists over a real
// MongoDB (Testcontainers), the app's own setup and the production guards, a seeded catalogue and a
// fake clock (TS-06). Every expectation is worked out by hand from the catalogue below.
//
// Calendar (Brasília): the day D is 2026-03-10; D 10h00 is 13:00Z. Unless a test moves the clock,
// "now" is D 09h00 (12:00Z).
//
//   code  where                       type         payments           occupancy  rounds (price, ends)                 price    discount
//   N1    RN NATAL CENTRO             Casa         FGTS FINANC OWN    UNOCC      1º 192.622 D10h · 2º 140.000 D+7     192.622  22.95 % (44 % from D10h)
//   N2    RN PARNAMIRIM N.PARNAMIRIM  Casa         FGTS               OCC        1 round 100.000 D+3                  100.000  50 %
//   N3    RN NATAL PONTA NEGRA        Apartamento  FINANC             unknown    1º 200.000 D+1 · 2º 150.000 D+5      200.000  33.33 %
//   N4    RN NATAL CENTRO             unknown      unknown            UNOCC      open-ended 80.000                    80.000   20 %
//   N5    RN NATAL LAGOA NOVA         Casa         (none listed)      OCC        never collected, list 120.000        120.000  20 %
//   N6    RN MOSSORO CENTRO           Casa         FGTS OWN           unknown    1 round 110.000 D+10                 110.000  45 %
//   N7    RN NATAL (no neighborhood)  Terreno      unknown            unknown    never collected, no price            unknown  unknown
//   not in the lists of N*: RN-PAST (every round passed), RN-GONE (unavailable)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { brasiliaInstant } from '../../src/auctions/domain/import-schedule.js';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { MEMBERSHIP_SOURCE } from '../../src/access/sources/membership.source.js';
import { OFFICE_PLAN_SOURCE } from '../../src/access/sources/office-plan.source.js';
import { SELF_ADVISED_SOURCE } from '../../src/access/sources/self-advised.source.js';
import { FavoritesModule } from '../../src/favorites/favorites.module.js';
import { RemindersModule } from '../../src/reminders/reminders.module.js';
import { UserEntity, type UserDocument } from '../../src/users/schemas/user.schema.js';
import { FakeAccessSources } from '../fakes/fake-access-sources.js';
import { AUTH_TEST_START, createAuthTestApp, type AuthTestApp } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';

const D = '2026-03-10';
// Brasília has no daylight saving time since 2019, so a day is 24 hours.
const at = (days: number, minutes = 600) =>
  new Date(brasiliaInstant(D, minutes).getTime() + days * 24 * 60 * 60 * 1000);
const NOW = at(0, 540); // D 09h00 Brasília
const money = (value: string) => Types.Decimal128.fromString(value);

interface Seed {
  code: string;
  state: string;
  city: string;
  neighborhood?: string;
  type?: string | null;
  modality?: string;
  payments?: string[] | null;
  occupancy?: string | null;
  appraisal?: string | null;
  list?: string | null;
  rounds?: { label: string; price: string | null; date: Date | null }[] | null;
  available?: boolean;
}

function toDoc(seed: Seed) {
  const phase = {
    modality: seed.modality ?? 'SFI_AUCTION',
    minimumPrice: seed.list === undefined || seed.list === null ? null : money(seed.list),
  };
  return {
    code: seed.code,
    available: seed.available ?? true,
    address: {
      state: seed.state,
      city: seed.city,
      ...(seed.neighborhood === undefined ? {} : { neighborhood: seed.neighborhood }),
    },
    // Production's shape (the importer writes a field only when the page states it): an unknown
    // `type` / `occupancy` is ABSENT; `null` is seeded where a test says so (N4 type, N6 occupancy).
    ...(seed.type === undefined ? {} : { propertyType: seed.type }),
    ...(seed.payments === undefined || seed.payments === null
      ? {}
      : { paymentMethods: seed.payments }),
    ...(seed.occupancy === undefined ? {} : { occupancy: seed.occupancy }),
    appraisalPrice:
      seed.appraisal === undefined || seed.appraisal === null ? null : money(seed.appraisal),
    phases: [phase],
    currentPhase: phase,
    ...(seed.rounds === undefined || seed.rounds === null
      ? {}
      : {
          rounds: seed.rounds.map((round) => ({
            label: round.label,
            minimumPrice: round.price === null ? null : money(round.price),
            date: round.date,
          })),
        }),
    updatedAt: new Date('2026-03-01T00:00:00.000Z'),
  };
}

const CATALOGUE: Seed[] = [
  {
    code: 'N1',
    state: 'RN',
    city: 'NATAL',
    neighborhood: 'CENTRO',
    type: 'Casa',
    payments: ['FGTS', 'FINANCING', 'OWN_RESOURCES'],
    occupancy: 'UNOCCUPIED',
    appraisal: '250000.00',
    list: '192622.00',
    rounds: [
      { label: '1º Leilão', price: '192622.00', date: at(0) },
      { label: '2º Leilão', price: '140000.00', date: at(7) },
    ],
  },
  {
    code: 'N2',
    state: 'RN',
    city: 'PARNAMIRIM',
    neighborhood: 'NOVA PARNAMIRIM',
    type: 'Casa',
    modality: 'ONLINE_SALES',
    payments: ['FGTS'],
    occupancy: 'OCCUPIED',
    appraisal: '200000',
    list: '100000',
    rounds: [{ label: 'Venda Online', price: '100000', date: at(3) }],
  },
  {
    code: 'N3',
    state: 'RN',
    city: 'NATAL',
    neighborhood: 'PONTA NEGRA',
    type: 'Apartamento',
    payments: ['FINANCING'],
    appraisal: '300000',
    list: '200000',
    rounds: [
      { label: '1º Leilão', price: '200000', date: at(1) },
      { label: '2º Leilão', price: '150000', date: at(5) },
    ],
  },
  {
    code: 'N4',
    state: 'RN',
    city: 'NATAL',
    neighborhood: 'CENTRO',
    type: null, // stored as null; the other unknown types are absent
    modality: 'DIRECT_ONLINE_SALES',
    occupancy: 'UNOCCUPIED',
    appraisal: '100000',
    list: '80000',
    rounds: [{ label: 'Venda Direta', price: '80000', date: null }],
  },
  {
    code: 'N5',
    state: 'RN',
    city: 'NATAL',
    neighborhood: 'LAGOA NOVA',
    type: 'Casa',
    payments: [],
    occupancy: 'OCCUPIED',
    appraisal: '150000',
    list: '120000',
  },
  {
    code: 'N6',
    state: 'RN',
    city: 'MOSSORO',
    neighborhood: 'CENTRO',
    type: 'Casa',
    payments: ['FGTS', 'OWN_RESOURCES'],
    occupancy: null, // stored as null; N3 and N7 leave it absent
    appraisal: '200000',
    list: '110000',
    rounds: [{ label: 'Licitação', price: '110000', date: at(10) }],
  },
  { code: 'N7', state: 'RN', city: 'NATAL', type: 'Terreno', appraisal: '90000' },
  {
    code: 'RN-PAST',
    state: 'RN',
    city: 'NATAL',
    neighborhood: 'INATIVO',
    type: 'Casa',
    appraisal: '1',
    list: '1',
    rounds: [{ label: '1º Leilão', price: '1', date: at(-2) }],
  },
  {
    code: 'RN-GONE',
    state: 'RN',
    city: 'CEARA-MIRIM',
    neighborhood: 'FANTASMA',
    type: 'Casa',
    available: false,
    appraisal: '1',
    list: '1',
  },
  // Another state: a house the RN searches must never show.
  {
    code: 'SP1',
    state: 'SP',
    city: 'SAO PAULO',
    neighborhood: 'SE',
    type: 'Casa',
    payments: ['FGTS', 'FINANCING'],
    occupancy: 'UNOCCUPIED',
    appraisal: '500000',
    list: '400000',
    rounds: [{ label: '1º Leilão', price: '400000', date: at(20) }],
  },
  // BR-005-10: the discount as shown (two places, half-even) against a minimum discount.
  { code: 'GO-40', state: 'GO', city: 'GOIANIA', appraisal: '100000', list: '60000' }, //            40.00
  { code: 'GO-3990', state: 'GO', city: 'GOIANIA', appraisal: '100000', list: '60100' }, //         39.90
  { code: 'GO-39995', state: 'GO', city: 'GOIANIA', appraisal: '100000', list: '60000.50' }, //    39.9995 -> 40.00
  { code: 'GO-39985', state: 'GO', city: 'GOIANIA', appraisal: '100000', list: '60015' }, //       39.985 -> 39.98 (half-even)
  // A neighborhood people type with its accent.
  {
    code: 'AL-1',
    state: 'AL',
    city: 'MACEIO',
    neighborhood: 'PAJUCARA',
    type: 'Casa',
    appraisal: '100000',
    list: '90000',
  },
  // The 2nd round ends today 10h00: active at 09h59, gone at 10h00.
  {
    code: 'BA-R2',
    state: 'BA',
    city: 'SALVADOR',
    neighborhood: 'BARRA',
    type: 'Apartamento',
    appraisal: '200000',
    list: '90000',
    rounds: [
      { label: '1º Leilão', price: '120000', date: at(-7) },
      { label: '2º Leilão', price: '90000', date: at(0) },
    ],
  },
  // Ties on the price, the discount and the date, to hold the order of a page boundary.
  ...Array.from({ length: 7 }, (_, index): Seed => ({
    code: `MG-T${index + 1}`,
    state: 'MG',
    city: 'BELO HORIZONTE',
    neighborhood: 'SAVASSI',
    type: 'Casa',
    modality: 'ONLINE_SALES',
    appraisal: '200000',
    list: '100000',
    rounds: [{ label: 'Venda Online', price: '100000', date: at(4) }],
  })),
  { code: 'MG-U1', state: 'MG', city: 'BELO HORIZONTE', appraisal: '200000' },
  { code: 'MG-U2', state: 'MG', city: 'BELO HORIZONTE', appraisal: '200000' },
  {
    code: 'MG-O1',
    state: 'MG',
    city: 'BELO HORIZONTE',
    appraisal: '200000',
    list: '100000',
    rounds: [{ label: 'Venda Direta', price: '100000', date: null }],
  },
];

describe('GET /api/auctions: SPEC-005 public search (integration)', () => {
  const db = useTestDatabase();
  let harness: AuthTestApp;
  const sources = new FakeAccessSources();

  const server = () => harness.app.getHttpServer() as Parameters<typeof request>[0];
  const setNow = (now: Date) => harness.clock.set(now);

  /** The codes of the first 100 results of a search, in order. */
  async function codes(query: string): Promise<string[]> {
    const response = await request(server()).get(`/api/auctions?pageSize=100&${query}`).expect(200);
    return (response.body.items as { code: string }[]).map((item) => item.code);
  }
  const sorted = async (query: string) => (await codes(query)).sort();

  beforeAll(async () => {
    harness = await createAuthTestApp(
      db,
      [AuctionsModule, FavoritesModule, RemindersModule],
      {
        IMPORT_ENABLED: 'false',
        SCRAPER_ENABLED: 'false',
        REMINDERS_ENABLED: 'false',
      },
      // SPEC-011/012 sources: the spec states which account is a member of an office with the advisor plan.
      (builder) =>
        builder
          .overrideProvider(MEMBERSHIP_SOURCE)
          .useValue(sources)
          .overrideProvider(OFFICE_PLAN_SOURCE)
          .useValue(sources)
          .overrideProvider(SELF_ADVISED_SOURCE)
          .useValue(sources),
    );
    const model = harness.moduleRef.get<Model<unknown>>(getModelToken(AuctionEntity.name));
    await model.collection.insertMany(CATALOGUE.map(toDoc));
  });

  afterAll(async () => {
    await harness.app.close();
  });

  describe('who can search (BR-005-01, BR-005-04, BR-005-05)', () => {
    it('answers visitors, and answers an account the very same results', async () => {
      // The account signs up while the clock is far ahead: its session must outlive the real
      // clock (the TTL monitor), see createAuthTestApp.
      const registered = await request(server())
        .post('/api/auth/register')
        .send({
          email: 'ana-busca@example.test',
          password: 'correct horse',
          name: 'Ana Teste',
          acceptTerms: true,
        })
        .expect(201);
      setNow(NOW);

      const visitor = await request(server()).get('/api/auctions?state=RN').expect(200);
      const account = await request(server())
        .get('/api/auctions?state=RN')
        .set('Authorization', `Bearer ${registered.body.accessToken as string}`)
        .expect(200);

      expect(visitor.body.total).toBe(7);
      expect(account.body).toEqual(visitor.body);
    });

    it('BR-005-05, AC-4: a visitor, a paid-tier account, an advisor-office member and a self-advised investor (the first two with favorites and reminders of their own) get byte-identical bodies for the same search, sort and page', async () => {
      const users = harness.moduleRef.get<Model<UserDocument>>(getModelToken(UserEntity.name));
      const signUp = async (email: string) => {
        const registered = await request(server())
          .post('/api/auth/register')
          .send({ email, password: 'correct horse', name: 'Ana Teste', acceptTerms: true })
          .expect(201);
        // favorites and reminders take a confirmed e-mail (BR-001-04)
        await users.updateOne({ email }, { $set: { emailVerified: true } });
        return {
          token: registered.body.accessToken as string,
          id: registered.body.user._id as string,
        };
      };

      try {
        // Registered while the clock is far ahead (the session must outlive the real clock).
        setNow(AUTH_TEST_START);
        const paid = await signUp('plano-pago@example.test');
        await users.updateOne({ email: 'plano-pago@example.test' }, { $set: { role: 'premium' } });
        const advisor = await signUp('assessor-busca@example.test');
        sources.forAccount(advisor.id, {
          memberships: [{ officeId: 'office-advisor' }],
          officePlans: {
            'office-advisor': { advisorPlanActive: true, readOnly: false, entitlements: [] },
          },
        });
        const selfAdvised = await signUp('autoassessorado-busca@example.test');
        // a self-advised investor with paid entitlements (SPEC-012)
        sources.forAccount(selfAdvised.id, {
          selfAdvised: true,
          selfAdvisedEntitlements: ['viability_analysis'],
        });
        setNow(NOW);

        const personasOf = async (token: string) =>
          (
            await request(server())
              .get('/api/auth/me')
              .set('Authorization', `Bearer ${token}`)
              .expect(200)
          ).body.personas as string[];
        // the premises: the advisor and the self-advised caller really are what they are, or the
        // comparison proves nothing
        expect(await personasOf(advisor.token)).toContain('advisor');
        expect(await personasOf(selfAdvised.token)).toContain('self_advised');
        const paidAccount = await users.findOne({ email: 'plano-pago@example.test' }).lean();
        expect(paidAccount?.role).toBe('premium');

        // callers with their own state: a favorite and a reminder on N1 and on another property
        // (BR-007-03, BR-007-13), through the real routes; the public search must not show any of it
        for (const { token } of [paid, advisor]) {
          for (const code of ['N1', 'N5']) {
            await request(server())
              .post('/api/favorites')
              .set('Authorization', `Bearer ${token}`)
              .send({ code })
              .expect(201);
          }
          for (const code of ['N1', 'N3']) {
            await request(server())
              .post('/api/reminders')
              .set('Authorization', `Bearer ${token}`)
              .send({
                auctionCode: code,
                roundLabel: code === 'N1' ? '2º Leilão' : '1º Leilão',
                leadMinutes: 60,
              })
              .expect(201);
          }
        }

        const asVisitor = (url: string) => request(server()).get(url).expect(200);
        const asAccount = (token: string) => (url: string) =>
          request(server()).get(url).set('Authorization', `Bearer ${token}`).expect(200);
        const callers = [
          asVisitor,
          asAccount(paid.token),
          asAccount(advisor.token),
          asAccount(selfAdvised.token),
        ];
        const urls = [
          // same filters, same sort, a non-default page
          '/api/auctions?state=RN&propertyType=Casa&sort=price_asc&page=2&pageSize=2',
          '/api/auctions?state=RN&sort=discount_desc&page=3&pageSize=2',
          '/api/auctions/N1',
          '/api/auctions/options/cities?state=RN',
          '/api/auctions/options/property-types?state=RN',
          '/api/auctions/neighborhoods?state=RN&city=NATAL',
          '/api/auctions/last-update',
        ];
        for (const url of urls) {
          const [visitor, ...others] = await Promise.all(callers.map((call) => call(url)));
          expect(visitor?.body, url).not.toEqual({});
          expect(visitor?.text, url).not.toBe('');
          for (const other of others) expect(other.text, url).toBe(visitor?.text);
        }
        const page = await asVisitor(urls[0] as string);
        expect(page.body.items.length).toBeGreaterThan(0); // not vacuously equal: a real page 2
      } finally {
        sources.reset();
        setNow(NOW);
      }
    });

    it('AC 3: saving a favorite takes an account: no credentials, no favorite (401)', async () => {
      await request(server()).post('/api/favorites').send({ code: 'N1' }).expect(401);
    });
  });

  describe('active properties only (BR-005-06)', () => {
    it('lists neither an unavailable property nor one whose every round passed', async () => {
      setNow(NOW);

      expect(await sorted('state=RN')).toEqual(['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7']);
    });

    it('keeps a property whose 2nd round ends today at 10h00 until 10h00, and not a moment longer', async () => {
      setNow(new Date(at(0).getTime() - 60_000)); // 09h59
      expect(await codes('state=BA')).toEqual(['BA-R2']);

      setNow(at(0)); // 10h00 sharp: a round ending now has passed (BR-004-13)
      expect(await codes('state=BA')).toEqual([]);
    });
  });

  describe('filters (BR-005-07, BR-005-08)', () => {
    it('state + several cities + a type: the houses of either city, nothing outside the state', async () => {
      setNow(NOW);

      expect(await sorted('state=RN&city=NATAL&city=PARNAMIRIM&propertyType=Casa')).toEqual([
        'N1',
        'N2',
        'N5',
      ]);
      // the comma form is the same
      expect(await sorted('state=RN&city=NATAL,PARNAMIRIM&propertyType=Casa')).toEqual([
        'N1',
        'N2',
        'N5',
      ]);
      // no state given: the city alone selects
      expect(await sorted('city=SAO%20PAULO&propertyType=Casa')).toEqual(['SP1']);
    });

    it('a city, a neighborhood and a modality are the stored text, any-of', async () => {
      setNow(NOW);

      expect(await sorted('state=RN&neighborhood=CENTRO')).toEqual(['N1', 'N4', 'N6']);
      expect(await sorted('state=RN&neighborhood=CENTRO&neighborhood=LAGOA%20NOVA')).toEqual([
        'N1',
        'N4',
        'N5',
        'N6',
      ]);
      expect(await sorted('state=RN&modality=ONLINE_SALES&modality=DIRECT_ONLINE_SALES')).toEqual([
        'N2',
        'N4',
      ]);
      // exact: a prefix matches nothing
      expect(await codes('state=RN&city=NAT')).toEqual([]);
    });

    it("old saved filters and URLs keep matching: a city or neighborhood as typed finds Caixa's form", async () => {
      setNow(NOW);

      const natal = ['N1', 'N3', 'N4', 'N5', 'N7'];
      expect(await sorted('state=RN&city=Natal')).toEqual(natal);
      expect(await sorted('state=RN&city=natal')).toEqual(natal);
      expect(await sorted('state=RN&city=NATAL')).toEqual(natal);
      expect(await sorted('state=AL&neighborhood=Pajuçara')).toEqual(['AL-1']);
      expect(await sorted('neighborhood=pajucara')).toEqual(['AL-1']);
      // the options take the same typed cities
      expect(
        (await request(server()).get('/api/auctions/neighborhoods?state=AL&city=Maceió')).body,
      ).toEqual({ neighborhoods: ['PAJUCARA'] });
      expect(
        (
          await request(server()).get(
            '/api/auctions/options/property-types?state=RN&city=Parnamirim',
          )
        ).body,
      ).toEqual({ propertyTypes: ['Casa'] });
    });

    it('payment methods: the property accepts EVERY one asked', async () => {
      setNow(NOW);

      expect(await sorted('state=RN&paymentMethods=FGTS&paymentMethods=FINANCING')).toEqual(['N1']);
      expect(await sorted('state=RN&paymentMethods=FGTS')).toEqual(['N1', 'N2', 'N6']);
      expect(await sorted('state=RN&paymentMethods=FINANCING,OWN_RESOURCES')).toEqual(['N1']);
    });

    it('BR-005-11: unknown payments and unknown type are excluded when asked for, included when not', async () => {
      setNow(NOW);

      // N4, N5 (an empty list), N7 do not say what they accept
      const asked = await sorted('state=RN&paymentMethods=FGTS');
      for (const unknown of ['N4', 'N5', 'N7']) expect(asked).not.toContain(unknown);
      expect(await sorted('state=RN')).toEqual(expect.arrayContaining(['N4', 'N5', 'N7']));
      // N4 has no type
      expect(await sorted('state=RN&propertyType=Casa&propertyType=Apartamento')).not.toContain(
        'N4',
      );
      expect(await sorted('state=RN')).toContain('N4');
    });

    it('seeds the unknown both ways: absent (what the importer writes) and an explicit null', async () => {
      const model = harness.moduleRef.get<Model<unknown>>(getModelToken(AuctionEntity.name));
      const raw = async (code: string) =>
        (await model.collection.findOne({ code })) as Record<string, unknown>;

      expect(await raw('N3')).not.toHaveProperty('occupancy'); // absent
      expect(await raw('N7')).not.toHaveProperty('occupancy');
      expect((await raw('N6')).occupancy).toBeNull(); // explicit null
      expect(await raw('N7')).not.toHaveProperty('paymentMethods');
      expect((await raw('N4')).propertyType).toBeNull();
      expect(await raw('MG-U1')).not.toHaveProperty('propertyType'); // absent
    });

    it('BR-005-11, D-51: unknown occupancy is NOT excluded by an occupancy filter', async () => {
      setNow(NOW);

      // N3 and N7 (occupancy absent) and N6 (null): occupancy unknown, so every one of them stays
      expect(await sorted('state=RN&occupancy=UNOCCUPIED')).toEqual(['N1', 'N3', 'N4', 'N6', 'N7']);
      expect(await sorted('state=RN&occupancy=OCCUPIED')).toEqual(['N2', 'N3', 'N5', 'N6', 'N7']);
    });

    it('the type and payment filters still exclude the unknown while occupancy keeps it', async () => {
      setNow(NOW);

      expect(await sorted('state=RN&propertyType=Casa&occupancy=UNOCCUPIED')).toEqual(['N1', 'N6']);
      expect(await sorted('state=RN&paymentMethods=FGTS&occupancy=UNOCCUPIED')).toEqual([
        'N1',
        'N6',
      ]);
    });

    it('different filters AND together', async () => {
      setNow(NOW);

      expect(
        await codes(
          'state=RN&city=NATAL&propertyType=Casa&paymentMethods=FGTS&occupancy=UNOCCUPIED&maxPrice=200000&minDiscount=20',
        ),
      ).toEqual(['N1']);
      expect(
        await codes('state=RN&city=NATAL&city=MOSSORO&propertyType=Terreno&minPrice=1'),
      ).toEqual([]);
    });
  });

  describe('price and discount (BR-005-10)', () => {
    it('the price range applies to the CURRENT minimum price, inclusive, unknown excluded', async () => {
      setNow(NOW);

      expect(await sorted('state=RN&minPrice=100000&maxPrice=120000')).toEqual(['N2', 'N5', 'N6']);
      expect(await sorted('state=RN&maxPrice=80000')).toEqual(['N4']);
      expect(await sorted('state=RN&minPrice=0')).toEqual(['N1', 'N2', 'N3', 'N4', 'N5', 'N6']);
    });

    it('SFI: maxPrice 150000 excludes the property before D 10h00 and includes it from exactly 10h00', async () => {
      setNow(new Date(at(0).getTime() - 1)); // 09:59:59.999 Brasília
      expect(await sorted('state=RN&maxPrice=150000')).not.toContain('N1');

      setNow(at(0)); // 10h00:00.000: the 2nd round (R$ 140.000) is the current one
      expect(await sorted('state=RN&maxPrice=150000')).toContain('N1');
      const answer = await request(server()).get('/api/auctions?state=RN&maxPrice=150000');
      const n1 = (
        answer.body.items as {
          code: string;
          currentMinimumPrice: string;
          discountPercent: string;
        }[]
      ).find((item) => item.code === 'N1');
      expect([n1?.currentMinimumPrice, n1?.discountPercent]).toEqual(['140000.00', '44.00']);
    });

    it('the discount filter compares the figure the API shows: 40 excludes 39.90 and includes 40.00', async () => {
      setNow(NOW);

      expect(await sorted('state=GO&minDiscount=40')).toEqual(['GO-39995', 'GO-40']);
      // the shown figures, for the record
      const all = await request(server()).get('/api/auctions?state=GO&pageSize=100');
      const shown = Object.fromEntries(
        (all.body.items as { code: string; discountPercent: string }[]).map((item) => [
          item.code,
          item.discountPercent,
        ]),
      );
      expect(shown).toEqual({
        'GO-40': '40.00',
        'GO-3990': '39.90',
        'GO-39995': '40.00',
        'GO-39985': '39.98',
      });
      // 39.985 is shown as 39.98 (half-even), so 39.99 excludes it and 39.98 includes it
      expect(await sorted('state=GO&minDiscount=39.99')).toEqual(['GO-39995', 'GO-40']);
      expect(await sorted('state=GO&minDiscount=39.98')).toEqual(['GO-39985', 'GO-39995', 'GO-40']);
    });

    it('minDiscount excludes a property whose discount is unknown', async () => {
      setNow(NOW);

      expect(await sorted('state=RN&minDiscount=0')).toEqual(['N1', 'N2', 'N3', 'N4', 'N5', 'N6']);
    });
  });

  describe('sorts (BR-005-12..14)', () => {
    it('date_asc is the default: the nearest round first, no date after every date', async () => {
      setNow(NOW);

      // N1 D10h, N3 D+1, N2 D+3, N6 D+10, then no date: N4 (open-ended), N5, N7 by code
      const expected = ['N1', 'N3', 'N2', 'N6', 'N4', 'N5', 'N7'];
      expect(await codes('state=RN')).toEqual(expected);
      expect(await codes('state=RN&sort=date_asc')).toEqual(expected);
    });

    it('price_asc and price_desc order by the CURRENT price, unknown last in both', async () => {
      setNow(NOW);

      expect(await codes('state=RN&sort=price_asc')).toEqual([
        'N4', // 80.000
        'N2', // 100.000
        'N6', // 110.000
        'N5', // 120.000
        'N1', // 192.622 (1st round)
        'N3', // 200.000
        'N7', // unknown
      ]);
      expect(await codes('state=RN&sort=price_desc')).toEqual([
        'N3',
        'N1',
        'N5',
        'N6',
        'N2',
        'N4',
        'N7',
      ]);
    });

    it('the order follows the clock: from D 10h00 the SFI property is at its 2nd round, R$ 140.000', async () => {
      setNow(at(0));

      expect(await codes('state=RN&sort=price_desc')).toEqual([
        'N3', // 200.000
        'N1', // 140.000: the 1st round ended at this very instant
        'N5',
        'N6',
        'N2',
        'N4',
        'N7',
      ]);
    });

    it('discount_desc orders by the discount as shown, ties by code, unknown last', async () => {
      setNow(NOW);

      expect(await codes('state=RN&sort=discount_desc')).toEqual([
        'N2', // 50
        'N6', // 45
        'N3', // 33.33
        'N1', // 22.95
        'N4', // 20 (tie: by code)
        'N5', // 20
        'N7', // unknown
      ]);
    });

    it.each(['date_asc', 'price_asc', 'price_desc', 'discount_desc'])(
      'BR-005-15: paging the whole catalogue by %s with 3 a page returns each property exactly once, in the order of one big page',
      async (sort) => {
        setNow(NOW);
        const all = await codes(`sort=${sort}`);
        const first = await request(server())
          .get(`/api/auctions?sort=${sort}&pageSize=3`)
          .expect(200);
        const pages = Math.ceil((first.body.total as number) / 3);
        const paged: string[] = [];

        for (let page = 1; page <= pages; page += 1) {
          const response = await request(server())
            .get(`/api/auctions?sort=${sort}&pageSize=3&page=${page}`)
            .expect(200);
          expect(response.body).toMatchObject({ total: all.length, page, pageSize: 3 });
          paged.push(...(response.body.items as { code: string }[]).map((item) => item.code));
        }

        expect(new Set(paged).size).toBe(paged.length); // never repeated
        expect(paged).toEqual(all); // never skipped, and the same order
        expect(paged.length).toBe(all.length);
        // the catalogue has ties on price, discount and date, so the tiebreak was needed
        expect(all.filter((code) => code.startsWith('MG-T'))).toHaveLength(7);
      },
    );

    it('the total counts every match, not the page', async () => {
      setNow(NOW);

      const response = await request(server()).get('/api/auctions?state=RN&pageSize=2&page=2');

      expect(response.body).toMatchObject({ total: 7, page: 2, pageSize: 2 });
      expect(response.body.items).toHaveLength(2);
    });
  });

  describe('options (BR-005-09)', () => {
    it('cities: only those of the state with an active property, sorted', async () => {
      setNow(NOW);

      const response = await request(server())
        .get('/api/auctions/options/cities?state=RN')
        .expect(200);

      // CEARA-MIRIM has only an unavailable property
      expect(response.body).toEqual({ cities: ['MOSSORO', 'NATAL', 'PARNAMIRIM'] });
      await request(server()).get('/api/auctions/options/cities').expect(400);
    });

    it('neighborhoods: only those with an active property in the selected cities', async () => {
      setNow(NOW);

      const natal = await request(server())
        .get('/api/auctions/neighborhoods?state=RN&city=NATAL')
        .expect(200);
      // INATIVO belongs to a property whose rounds have all passed; N7 has no neighborhood
      expect(natal.body).toEqual({ neighborhoods: ['CENTRO', 'LAGOA NOVA', 'PONTA NEGRA'] });

      const two = await request(server())
        .get('/api/auctions/neighborhoods?state=RN&city=NATAL&city=PARNAMIRIM')
        .expect(200);
      expect(two.body).toEqual({
        neighborhoods: ['CENTRO', 'LAGOA NOVA', 'NOVA PARNAMIRIM', 'PONTA NEGRA'],
      });
    });

    it('options follow the clock: a property whose last round ends leaves the lists at that instant', async () => {
      setNow(new Date(at(0).getTime() - 60_000)); // 09h59
      const neighborhoods = '/api/auctions/neighborhoods?state=BA&city=SALVADOR';
      expect((await request(server()).get(neighborhoods)).body).toEqual({
        neighborhoods: ['BARRA'],
      });

      setNow(at(0)); // 10h00
      expect((await request(server()).get(neighborhoods)).body).toEqual({ neighborhoods: [] });
      expect((await request(server()).get('/api/auctions/options/cities?state=BA')).body).toEqual({
        cities: [],
      });
    });

    it('property types: the non-null types of the active properties, narrowed by state and cities', async () => {
      setNow(NOW);

      const rn = await request(server()).get('/api/auctions/options/property-types?state=RN');
      expect(rn.body).toEqual({ propertyTypes: ['Apartamento', 'Casa', 'Terreno'] });
      const parnamirim = await request(server()).get(
        '/api/auctions/options/property-types?state=RN&city=PARNAMIRIM',
      );
      expect(parnamirim.body).toEqual({ propertyTypes: ['Casa'] });
      const natal = await request(server()).get(
        '/api/auctions/options/property-types?state=RN&city=NATAL,MOSSORO',
      );
      expect(natal.body).toEqual({ propertyTypes: ['Apartamento', 'Casa', 'Terreno'] });
      const everywhere = await request(server()).get('/api/auctions/options/property-types');
      expect(everywhere.body.propertyTypes).toEqual(['Apartamento', 'Casa', 'Terreno']);
    });
  });

  describe('input is data, never a query (SC-10)', () => {
    it.each([
      'city[$ne]=x',
      'state[$ne]=RN',
      'propertyType[$regex]=.*',
      'minPrice[$gt]=0',
      'sort[$ne]=price_asc',
    ])('refuses %s', async (pair) => {
      setNow(NOW);

      await request(server()).get(`/api/auctions?${pair}`).expect(400);
    });

    it('treats "$ne", ".*" and "{...}" in a city as the text they are: nothing matches, nothing leaks', async () => {
      setNow(NOW);

      for (const text of ['%24ne', '.*', '%7B%22%24ne%22%3Anull%7D']) {
        const response = await request(server()).get(`/api/auctions?city=${text}`).expect(200);
        expect(response.body.total).toBe(0);
      }
    });

    it('refuses more than 30 values of a list and a text over 100 characters, never cutting them', async () => {
      const many = Array.from({ length: 31 }, (_, index) => `C${index}`).join(',');

      await request(server()).get(`/api/auctions?city=${many}`).expect(400);
      await request(server())
        .get(`/api/auctions?city=${'x'.repeat(101)}`)
        .expect(400);
    });
  });
});
