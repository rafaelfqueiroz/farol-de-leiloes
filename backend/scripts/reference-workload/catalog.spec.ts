import { describe, expect, it } from 'vitest';
import { fromStoredRound } from '../../src/auctions/auction.mapper.js';
import { isActive } from '../../src/auctions/domain/active.js';
import { copyKey } from '../../src/auctions/domain/copy-keys.js';
import { currentRound, discountPercent } from '../../src/auctions/domain/rounds.js';
import { PaymentMethod, PhaseModality } from '../../src/auctions/schemas/auction.schema.js';
import { Decimal } from '../../src/common/money/money.js';
import {
  FIXTURE_AUCTIONS,
  STATE_WEIGHTS,
  generatedCode,
  referenceCatalog,
  seededRandom,
} from './catalog.js';
import { E2E_MONGO_HOST, seedTargetProblem } from './target.js';

// 2026-03-02 12:00 UTC = 09:00 in Brasília, a Monday.
const REFERENCE = new Date('2026-03-02T12:00:00Z');
const FIXTURE_COUNT = Object.keys(FIXTURE_AUCTIONS).length;
const catalog = (size: number, seed = 3) => [
  ...referenceCatalog({ size, seed, referenceDate: REFERENCE }),
];

describe('BR-003-08: the reference catalog', () => {
  it('is deterministic: the same seed and reference date give the same documents', () => {
    expect(JSON.stringify(catalog(200))).toBe(JSON.stringify(catalog(200)));
    expect(JSON.stringify(catalog(200, 4))).not.toBe(JSON.stringify(catalog(200)));
  });

  it('carries the fixtures first, then exactly `size` generated auctions with unique codes', () => {
    const auctions = catalog(500);
    const fixtures = FIXTURE_COUNT;
    expect(auctions).toHaveLength(500 + fixtures);
    expect(auctions[0]?.code).toBe(FIXTURE_AUCTIONS.BRASILIA_TEN_AM);
    expect(new Set(auctions.map((auction) => auction.code)).size).toBe(500 + fixtures);
    // Caixa-like 13-digit codes; 9 is reserved for fixtures.
    expect(generatedCode(1)).toBe('2000000000001');
    expect(generatedCode(35_000)).toBe('1000000035000');
    expect(auctions.slice(fixtures).every((auction) => /^[1-8]\d{12}$/.test(auction.code))).toBe(
      true,
    );
  });

  it('publishes the fixture for 26/01/2026 - 10h00 Brasília, i.e. 13:00 UTC (BR-003-25)', () => {
    const [fixture] = catalog(0);
    expect(fixture?.currentPhase?.phaseDates).toEqual([new Date('2026-01-26T13:00:00.000Z')]);
  });

  it('covers all 27 states, weighted like the Caixa list (RJ and SP far above RR)', () => {
    const auctions = catalog(10_000).slice(FIXTURE_COUNT);
    const perState = new Map<string, number>();
    for (const auction of auctions) {
      const state = auction.address?.state ?? '';
      perState.set(state, (perState.get(state) ?? 0) + 1);
    }
    expect([...perState.keys()].sort()).toEqual(Object.keys(STATE_WEIGHTS).sort());
    // RJ is 150‰ of the weight: ~1 500 of 10 000; RR is 4‰: ~40. Wide bounds, same seed.
    expect(perState.get('RJ')).toBeGreaterThan(1_300);
    expect(perState.get('RJ')).toBeLessThan(1_700);
    expect(perState.get('RR')).toBeLessThan(100);
  });

  it('stores prices as Decimal128 with two places, the minimum at 34–89% of the appraisal (AR-17)', () => {
    for (const auction of catalog(300).slice(FIXTURE_COUNT)) {
      const appraisal = auction.appraisalPrice?.toString() ?? '';
      const minimum = auction.currentPhase?.minimumPrice?.toString() ?? '';
      expect(appraisal).toMatch(/^\d+(\.\d{1,2})?$/); // MONEY_PATTERN: whole reais here
      expect(minimum).toMatch(/^\d+(\.\d{1,2})?$/);
      // AR-17: compared as Decimals, never floats.
      const ratio = new Decimal(minimum).div(appraisal);
      // 40% at least; an SFI auction whose 1st round is over lists the 2nd's price, 85% of that.
      expect(ratio.gte('0.34')).toBe(true);
      expect(ratio.lt('0.9')).toBe(true);
    }
  });

  it('dates every non-online sale at a whole Brasília hour, mostly after the reference day', () => {
    const dated = catalog(1_000)
      .slice(FIXTURE_COUNT)
      .filter((auction) => auction.currentPhase?.modality !== PhaseModality.ONLINE_SALES);
    const firsts = dated.map((auction) => auction.currentPhase?.phaseDates?.[0]);
    expect(firsts.every((date) => date instanceof Date && date.getUTCMinutes() === 0)).toBe(true);
    const future = firsts.filter((date) => date && date > REFERENCE).length;
    expect(future / firsts.length).toBeGreaterThan(0.8);
  });

  it('refuses a negative or fractional size', () => {
    expect(() => catalog(-1)).toThrow('non-negative integer');
    expect(() => catalog(1.5)).toThrow('non-negative integer');
  });

  it('draws the same sequence from the same seed', () => {
    const a = seededRandom(7);
    const b = seededRandom(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

const byCode = (code: string) => {
  const found = catalog(0).find((auction) => auction.code === code);
  if (!found) throw new Error(`fixture ${code} missing`);
  return found;
};
const iso = (dates: ReadonlyArray<Date | null | undefined>) => dates.map((d) => d?.toISOString());
const price = (value: { toString(): string } | null | undefined) => value?.toString();

describe('SPEC-005: the fields the generated auctions carry', () => {
  const generated = catalog(2_000).slice(FIXTURE_COUNT);
  const collected = generated.filter((auction) => auction.detailsCollectedAt !== null);
  const pending = generated.filter((auction) => auction.detailsCollectedAt === null);

  it('is deterministic over the new fields too', () => {
    expect(JSON.stringify(catalog(300))).toBe(JSON.stringify(catalog(300)));
  });

  it('has collected and pending properties, in about 85/15', () => {
    expect(collected.length / generated.length).toBeGreaterThan(0.8);
    expect(collected.length / generated.length).toBeLessThan(0.9);
    expect(pending.length).toBeGreaterThan(100);
  });

  it('leaves every detail field absent or unknown on a pending property (BR-004-15)', () => {
    for (const auction of pending) {
      expect(auction.paymentMethods).toBeUndefined();
      expect(auction.currentPhase?.paymentMethods).toBeUndefined();
      expect(auction.expenseRules).toBeUndefined();
      expect(auction.rounds).toBeUndefined();
      expect(auction.occupancy).toBeUndefined();
      expect(auction.photos).toBeUndefined();
    }
  });

  it('gives every pending property, fixtures included, the type the list wrote and no occupancy (BR-004-15, BR-005-22)', () => {
    // The list applier writes propertyType on insert; only the detail collection writes occupancy.
    const pendingAll = catalog(300).filter((auction) => auction.detailsCollectedAt === null);
    expect(pendingAll.length).toBeGreaterThan(3);
    for (const auction of pendingAll) {
      expect(auction.propertyType, auction.code).toEqual(expect.any(String));
      expect(auction.occupancy ?? null, auction.code).toBeNull();
    }
  });

  it('carries all three states: payment methods known, [] none published, absent pending', () => {
    expect(collected.some((a) => (a.paymentMethods?.length ?? 0) > 0)).toBe(true);
    expect(collected.some((a) => a.paymentMethods?.length === 0)).toBe(true);
    expect(collected.every((a) => a.paymentMethods !== undefined)).toBe(true);
    expect(collected.some((a) => a.expenseRules?.length === 0)).toBe(true);
    expect(collected.some((a) => (a.expenseRules?.length ?? 0) > 0)).toBe(true);
  });

  it('carries occupied, unoccupied and unknown (null) occupancy', () => {
    const states = new Set(collected.map((a) => a.occupancy));
    expect(states).toEqual(new Set(['OCCUPIED', 'UNOCCUPIED', null]));
  });

  it('gives an SFI auction two dated rounds and a direct online sale one open-ended round', () => {
    const sfi = collected.find((a) => a.currentPhase?.modality === PhaseModality.SFI_AUCTION);
    expect(sfi?.rounds?.map((r) => r.label)).toEqual(['1º Leilão', '2º Leilão']);
    expect(sfi?.rounds?.every((r) => r.date instanceof Date)).toBe(true);
    // AR-17: the 2nd round is 85% of the 1st, as Decimals.
    const [first, second] = sfi?.rounds ?? [];
    expect(
      new Decimal(String(second?.minimumPrice)).div(String(first?.minimumPrice)).toFixed(2),
    ).toBe('0.85');
    const direct = collected.find(
      (a) => a.currentPhase?.modality === PhaseModality.DIRECT_ONLINE_SALES,
    );
    expect(direct?.rounds).toHaveLength(1);
    expect(direct?.rounds?.[0]?.date).toBeNull();
  });

  it('prices an SFI auction with the 1st round over at the running (2nd) round, as the list does (BR-004-07)', () => {
    const sfi = generated.filter((a) => a.currentPhase?.modality === PhaseModality.SFI_AUCTION);
    const firstPast = (a: (typeof sfi)[number]) =>
      (a.currentPhase?.phaseDates?.[0]?.getTime() ?? Infinity) < REFERENCE.getTime();
    const overFirst = sfi.filter((a) => a.detailsCollectedAt !== null && firstPast(a));
    const onFirst = sfi.filter((a) => a.detailsCollectedAt !== null && !firstPast(a));
    expect(overFirst.length).toBeGreaterThan(3);
    expect(onFirst.length).toBeGreaterThan(3);
    for (const a of overFirst) {
      // the list's price is the 2nd round's, which is what the API shows as current
      expect(price(a.currentPhase?.minimumPrice), a.code).toBe(price(a.rounds?.[1]?.minimumPrice));
    }
    for (const a of onFirst) {
      expect(price(a.currentPhase?.minimumPrice), a.code).toBe(price(a.rounds?.[0]?.minimumPrice));
    }
    // a pending one is priced the same way: the round running when the list was made
    for (const a of sfi.filter((x) => x.detailsCollectedAt === null && firstPast(x))) {
      const appraisal = new Decimal(String(a.appraisalPrice));
      // 0.85 x (40..89% of the appraisal) = 34..75.65% of it
      const ratio = new Decimal(String(a.currentPhase?.minimumPrice)).div(appraisal);
      expect(ratio.gte('0.34') && ratio.lt('0.7565'), a.code).toBe(true);
    }
  });

  it('stores photos and documents on some, never a public URL for a matrícula (SC-18)', () => {
    expect(collected.some((a) => (a.photos?.length ?? 0) === 3)).toBe(true);
    expect(collected.some((a) => a.photos === undefined)).toBe(true);
    const withMatricula = generated.filter((a) => a.matricula);
    expect(withMatricula.length).toBeGreaterThan(0);
    for (const a of withMatricula) {
      expect(a.matricula?.publicUrl).toBeUndefined();
      expect(a.matricula?.storageKey).toMatch(/^private\//);
    }
    expect(generated.filter((a) => a.edital).length).toBeGreaterThan(withMatricula.length);
  });

  it('marks every generated property seen by the list at the reference date', () => {
    expect(generated.every((a) => a.listSeenAt?.getTime() === REFERENCE.getTime())).toBe(true);
  });
});

describe('SPEC-005: the named fixtures, with hand-written expected values (TS-04)', () => {
  // The reference is 2026-03-02 09:00 Brasília; every date below is at 10h00 Brasília = 13:00 UTC.
  const activeAt = (f: ReturnType<typeof byCode>, now: Date) =>
    isActive(
      { available: f.available ?? true, rounds: (f.rounds ?? []).map(fromStoredRound) },
      now,
    );

  it('BRASILIA_TEN_AM keeps its published date and stays an active, typical property page (AC-22)', () => {
    const f = byCode(FIXTURE_AUCTIONS.BRASILIA_TEN_AM);
    expect(f.currentPhase?.phaseDates).toEqual([new Date('2026-01-26T13:00:00.000Z')]);
    // The axe and performance routes open this page: it has no collected round, so it is active
    // (BR-004-16) whatever the date of the run, and the page keeps no "no longer available" notice.
    expect(f.rounds).toBeUndefined();
    expect(activeAt(f, REFERENCE)).toBe(true);
  });

  it('PAST_ROUND: available, its only round ended 5 days before the reference, so inactive', () => {
    const f = byCode(FIXTURE_AUCTIONS.PAST_ROUND);
    expect(f.available).toBe(true);
    expect(f.rounds?.map((r) => r.label)).toEqual(['Licitação']);
    // 2026-03-02 minus 5 days = 2026-02-25, 10h00 Brasília = 13:00 UTC.
    expect(iso(f.rounds?.map((r) => r.date) ?? [])).toEqual(['2026-02-25T13:00:00.000Z']);
    expect(activeAt(f, REFERENCE)).toBe(false);
  });

  it('SC-18, TS-27: stored files use the importer key layout (copyKey)', () => {
    const f = byCode(FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING);
    const code = FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING;
    expect(f.matricula?.storageKey).toBe(
      copyKey('MATRICULA', code, f.matricula?.contentHash ?? '', 'pdf'),
    );
    expect(f.edital?.storageKey).toBe(copyKey('EDITAL', code, f.edital?.contentHash ?? '', 'pdf'));
    expect(f.matricula?.publicUrl).toBeUndefined();
    // TS-04: the layout written out, the hash prefix being sha256("edital:9000000000011")[0..16]
    expect(f.edital?.storageKey).toBe('auctions/9000000000011/edital/285ecc7b3f83bb7f.pdf');
    expect(f.photos).toHaveLength(3);
    for (const photo of f.photos ?? []) {
      expect(photo.storageKey).toMatch(new RegExp(`^auctions/${code}/photos/[0-9a-f]{16}\\.jpg$`));
      expect(photo.publicUrl).toContain('.test/');
    }
  });

  it('RN Natal: FGTS + financing, unoccupied, with photos, edital and matrícula (AC-8, AC-10)', () => {
    const f = byCode(FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING);
    expect([f.address?.city, f.address?.state, f.propertyType]).toEqual(['Natal', 'RN', 'Casa']);
    expect(f.paymentMethods).toEqual([PaymentMethod.FGTS, PaymentMethod.FINANCING]);
    expect(f.occupancy).toBe('UNOCCUPIED');
    expect(f.photos).toHaveLength(3);
    expect(f.edital?.publicUrl).toBe('https://files.farol.test/editais/9000000000011.pdf');
    expect(f.matricula?.storageKey).toMatch(/^private\/auctions\/9000000000011\/matricula\//);
    expect(f.documentVersions?.map((v) => v.kind)).toEqual(['EDITAL', 'MATRICULA']);
  });

  it('links to a fake Caixa listing on a .test host, never a real address (AC-19, TS-07)', () => {
    const f = byCode(FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING);
    expect(f.detailsUrl).toBe('https://caixa.example.test/imovel/9000000000011');
  });

  it('RN Parnamirim: FGTS only, occupied', () => {
    const f = byCode(FIXTURE_AUCTIONS.RN_PARNAMIRIM_FGTS_ONLY);
    expect([f.address?.city, f.address?.state]).toEqual(['Parnamirim', 'RN']);
    expect(f.paymentMethods).toEqual([PaymentMethod.FGTS]);
    expect(f.occupancy).toBe('OCCUPIED');
    expect(iso(f.rounds?.map((r) => r.date) ?? [])).toEqual(['2026-03-22T17:00:00.000Z']);
  });

  it('RN Natal with payments unknown: details pending, no list written (AC-9)', () => {
    const f = byCode(FIXTURE_AUCTIONS.RN_NATAL_PAYMENTS_UNKNOWN);
    expect(f.address?.city).toBe('Natal');
    expect(f.detailsCollectedAt).toBeNull();
    expect(f.paymentMethods).toBeUndefined();
    expect(f.currentPhase?.paymentMethods).toBeUndefined();
  });

  it('RN Natal with occupancy unknown: null, payments known (AC-10)', () => {
    const f = byCode(FIXTURE_AUCTIONS.RN_NATAL_OCCUPANCY_UNKNOWN);
    expect(f.address?.city).toBe('Natal');
    expect(f.occupancy).toBeNull();
    expect(f.paymentMethods).toEqual([PaymentMethod.FGTS, PaymentMethod.FINANCING]);
  });

  it('SFI: the 1st round passed yesterday, the 2nd is current at R$ 140.000 (AC-12)', () => {
    const f = byCode(FIXTURE_AUCTIONS.SFI_SECOND_ROUND_CURRENT);
    expect(f.rounds?.map((r) => r.label)).toEqual(['1º Leilão', '2º Leilão']);
    expect(iso(f.rounds?.map((r) => r.date) ?? [])).toEqual([
      '2026-03-01T13:00:00.000Z',
      '2026-03-16T13:00:00.000Z',
    ]);
    expect(f.rounds?.map((r) => price(r.minimumPrice))).toEqual(['192622', '140000']);
    expect(price(f.currentPhase?.minimumPrice)).toBe('140000');
    expect(f.available).toBe(true);
  });

  const discountOf = (f: ReturnType<typeof byCode>) =>
    discountPercent(
      new Decimal(String(f.appraisalPrice)),
      new Decimal(String(f.rounds?.[0]?.minimumPrice)),
    )
      ?.toDecimalPlaces(2)
      .toFixed(2);

  it('discount: 39.90% beside the 40.00% one, so a 40% minimum splits them (AC-11)', () => {
    // 200 000.00 appraisal: (200 000 - 120 200) / 200 000 = 0.399 -> 39.90%; (200 000 - 120 000) / 200 000 = 0.4 -> 40.00%.
    expect(discountOf(byCode(FIXTURE_AUCTIONS.RN_NATAL_DISCOUNT_39_9))).toBe('39.90');
    expect(discountOf(byCode(FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING))).toBe('40.00');
    expect(byCode(FIXTURE_AUCTIONS.RN_NATAL_DISCOUNT_39_9).address?.city).toBe('Natal');
  });

  it('SFI: the 1st round is still running at R$ 192.622, the 2nd (R$ 140.000) comes later (AC-12)', () => {
    const f = byCode(FIXTURE_AUCTIONS.SFI_FIRST_ROUND_RUNNING);
    const rounds = (f.rounds ?? []).map(fromStoredRound);
    expect(iso(rounds.map((r) => r.date))).toEqual([
      '2026-03-04T13:00:00.000Z', // reference + 2 days, 10h00 Brasília
      '2026-03-19T13:00:00.000Z', // reference + 17 days
    ]);
    expect(rounds.map((r) => price(r.minimumPrice))).toEqual(['192622', '140000']);
    expect(currentRound(rounds, REFERENCE)?.label).toBe('1º Leilão');
    // BR-004-07: the list's price is the running round's.
    expect(price(f.currentPhase?.minimumPrice)).toBe('192622');
  });

  it('AC-15: one Natal neighbourhood holds only an inactive property', () => {
    const inNeighbourhood = catalog(2_000).filter(
      (a) => a.address?.city === 'Natal' && a.address.neighborhood === 'Bairro Inativo',
    );
    expect(inNeighbourhood.map((a) => a.code)).toEqual([
      FIXTURE_AUCTIONS.RN_NATAL_INACTIVE_NEIGHBOURHOOD,
    ]);
    expect(inNeighbourhood.map((a) => activeAt(a, REFERENCE))).toEqual([false]);
  });

  it('collected with no payment method and no expense rule: both [], never absent (BR-005-22)', () => {
    const f = byCode(FIXTURE_AUCTIONS.COLLECTED_NO_LISTS);
    expect(f.detailsCollectedAt).toEqual(REFERENCE);
    expect([f.paymentMethods, f.expenseRules]).toEqual([[], []]);
    expect(f.currentPhase?.paymentMethods).toEqual([]);
  });

  it('details pending: nothing collected (AC-17, AC-18)', () => {
    const f = byCode(FIXTURE_AUCTIONS.DETAILS_PENDING);
    expect(f.detailsCollectedAt).toBeNull();
    expect(f.paymentMethods).toBeUndefined();
    expect(f.occupancy).toBeUndefined();
    expect(f.propertyType).toBe('Casa');
    expect(f.expenseRules).toBeUndefined();
    expect(f.rounds).toBeUndefined();
    expect(f.photos).toBeUndefined();
    expect(f.available).toBe(true);
  });

  it('no longer for sale: unavailable, last seen 30 days before the reference (AC-20)', () => {
    const f = byCode(FIXTURE_AUCTIONS.UNAVAILABLE_30_DAYS);
    expect(f.available).toBe(false);
    expect(f.listSeenAt).toEqual(new Date('2026-01-31T12:00:00.000Z'));
    expect(f.photos).toHaveLength(2);
    expect(iso(f.rounds?.map((r) => r.date) ?? [])).toEqual(['2026-01-16T13:00:00.000Z']);
  });
});

describe('DV-19: where the seed may write', () => {
  it('accepts the E2E stack MongoDB', () => {
    expect(seedTargetProblem(`mongodb://${E2E_MONGO_HOST}:27017/farol-e2e`)).toBeNull();
  });

  it('refuses the developer database unless its host is named explicitly', () => {
    expect(seedTargetProblem('mongodb://localhost:27017/auctions')).toContain('SEED_ALLOW_HOSTS');
    expect(
      seedTargetProblem('mongodb://localhost:55001/t_seed?directConnection=true', ['localhost']),
    ).toBeNull();
  });

  it('refuses Atlas even when named', () => {
    expect(seedTargetProblem('mongodb+srv://user:pw@cluster0.abcde.mongodb.net/farol')).toContain(
      'Atlas',
    );
    expect(seedTargetProblem('mongodb://a.mongodb.net:27017/farol', ['a.mongodb.net'])).toContain(
      'Atlas',
    );
  });

  it('checks every host of a replica-set URI, and needs a database name', () => {
    expect(seedTargetProblem('mongodb://mongo-e2e:27017,other:27017/farol')).toContain('other');
    expect(seedTargetProblem('mongodb://mongo-e2e:27017/')).toContain('database');
    expect(seedTargetProblem('http://mongo-e2e/farol')).toContain('mongodb://');
  });
});
