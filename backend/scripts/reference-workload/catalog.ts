// SPEC-003 BR-003-08: the catalog part of the reference workload — a deterministic, synthetic
// catalog the size of the full Caixa catalog for all states. Pure: no database, no clock and no
// randomness that is not seeded, so the same options always give the same documents (TS-06).
//
// Everything here is generated and obviously fake (TS-27): no real address, no real code. City
// names are public place names; streets and neighbourhoods are numbered placeholders.
import { createHash } from 'node:crypto';
import { TZDate } from '@date-fns/tz';
import { toStoredPhase, toStoredRound } from '../../src/auctions/auction.mapper.js';
import { copyKey } from '../../src/auctions/domain/copy-keys.js';
import { currentRound, roundPrice, type Round } from '../../src/auctions/domain/rounds.js';
import type { Phase } from '../../src/auctions/interfaces/auction.interface.js';
import {
  type AuctionEntity,
  type AuctionFile,
  type ExpenseRule,
  type Occupancy,
  PaymentMethod,
  PhaseModality,
  type StoredDocumentVersion,
} from '../../src/auctions/schemas/auction.schema.js';
import {
  BRASILIA_TIME_ZONE,
  brasiliaWallClockToInstant,
} from '../../src/common/clock/brasilia-time.js';
import { toDecimal128 } from '../../src/common/money/decimal128.js';
import { Decimal } from '../../src/common/money/money.js';

/**
 * The order of magnitude of the full Caixa catalog for all states as imported (BR-003-08). The
 * live list moves day to day; the performance run (BR-003-06..10) states the count it ran with.
 */
export const FULL_CATALOG_SIZE = 35_000;

/**
 * The fixed auctions every seeded catalog carries, whatever its size, so E2E specs can open a
 * known property page. Their codes start with 9, which no generated code does. The dates of the
 * fixtures below are relative to the reference date (the seed's "now" in the E2E stack), except
 * `BRASILIA_TEN_AM`, whose date is the published one.
 *
 * AC ids are the n-th acceptance criterion of SPEC-005 (counting its list from 1) and BR ids are
 * the spec's own; both are listed so a fixture is never edited without knowing what rests on it.
 *
 * - `BRASILIA_TEN_AM`: published as "26/01/2026 - 10h00", Brasília time (SPEC-003 BR-003-25): the
 *   property page must show `26/01/2026 10:00` whatever the browser's zone (BR-003-23; SPEC-005
 *   AC-22). The shared page of the axe, 360 px and performance runs: details not collected and no
 *   round, so it is active (BR-004-16) whatever the date of the run. Keep it so.
 * - `RN_NATAL_FGTS_FINANCING`: Natal, Casa, FGTS + financing, unoccupied, photos, edital and
 *   matrícula, expense rules (AC-1, AC-5, AC-7, AC-8, AC-10, AC-15, AC-19).
 * - `RN_PARNAMIRIM_FGTS_ONLY`: Parnamirim, Casa, FGTS only, occupied: the one the FGTS +
 *   financing filter excludes (AC-7, AC-8).
 * - `RN_NATAL_PAYMENTS_UNKNOWN`: Natal, Casa, payment methods unknown (null): excluded by any
 *   payment filter, included with none (AC-9). The API says "unknown" only while the details are
 *   not collected (auction.mapper detailList), so its details are pending here.
 * - `RN_NATAL_OCCUPANCY_UNKNOWN`: Natal, Casa, occupancy unknown (null): passes the occupancy
 *   filters and reads "ocupação não informada", never "desocupado" (AC-10).
 * - `RN_NATAL_DISCOUNT_39_9`: Natal, Casa, appraisal R$ 200.000,00 and 1st-round price
 *   R$ 120.200,00: a 39,90% discount, which a 40% minimum excludes while `RN_NATAL_FGTS_FINANCING`
 *   (R$ 120.000,00, exactly 40,00%) stays in (AC-11).
 * - `SFI_SECOND_ROUND_CURRENT`: SFI, 1st round (R$ 192.622,00) over yesterday, 2nd round
 *   (R$ 140.000,00) running, so the current price is the 2nd's (AC-12).
 * - `SFI_FIRST_ROUND_RUNNING`: SFI, 1st round (R$ 192.622,00) still running (ends in 2 days),
 *   2nd round (R$ 140.000,00) later: the other half of AC-12, out of a R$ 150.000 maximum.
 * - `DETAILS_PENDING`: details not collected: payment methods, occupancy, expense rules, photos
 *   and rounds unknown (AC-17, AC-18; the "not yet available" states).
 * - `PAST_ROUND`: available, its only collected round ended 5 days before the reference date, so
 *   it is no longer active (BR-004-16) and its page says so (AC-13's end state, without a clock).
 * - `UNAVAILABLE_30_DAYS`: marked unavailable, last seen 30 days before the reference date, still
 *   opens by URL with its last known data (AC-20).
 * - `RN_NATAL_INACTIVE_NEIGHBOURHOOD`: Natal, "Bairro Inativo", unavailable: the only property of
 *   its neighbourhood, so Natal's neighbourhood list must not offer it (AC-15).
 *
 * - `COLLECTED_NO_LISTS`: details collected and Caixa published no payment method and no expense
 *   rule: both read [] ("none"), the contrast to the null ("unknown") of a pending property
 *   (BR-005-22; AC-9, AC-17).
 *
 * Deliberately not seeded:
 * - AC-13 (an SFI 2nd round ending today at 10h00, in results at 09h59 and gone at 10h00) needs
 *   the clock to cross a fixed instant; the seed's date is fixed when the stack is seeded, so no
 *   fixture can sit there on a later run. It is held with a fake clock (AR-24) below the stack.
 * - AC-9's wording ("collected today with payment methods unknown") cannot be produced: a
 *   collected property with no list reads [] (BR-005-22), so `RN_NATAL_PAYMENTS_UNKNOWN` is a
 *   pending property.
 * - AC-1 to AC-6 and AC-21 are about access and routes, not data (any code works; an unknown one
 *   is made up by the spec).
 * - AC-14 (direct online sales last, paging without repeats) is held by the generated catalog,
 *   whose direct online sales have no date.
 * - AC-16 (last update after a failed import day) is held by the seeded Import Runs
 *   (`import-runs.ts`), not by auctions.
 */
export const FIXTURE_AUCTIONS = {
  BRASILIA_TEN_AM: '9000000000001',
  RN_NATAL_FGTS_FINANCING: '9000000000011',
  RN_PARNAMIRIM_FGTS_ONLY: '9000000000012',
  RN_NATAL_PAYMENTS_UNKNOWN: '9000000000013',
  RN_NATAL_OCCUPANCY_UNKNOWN: '9000000000014',
  RN_NATAL_DISCOUNT_39_9: '9000000000015',
  SFI_SECOND_ROUND_CURRENT: '9000000000021',
  SFI_FIRST_ROUND_RUNNING: '9000000000022',
  DETAILS_PENDING: '9000000000031',
  UNAVAILABLE_30_DAYS: '9000000000041',
  PAST_ROUND: '9000000000042',
  RN_NATAL_INACTIVE_NEIGHBOURHOOD: '9000000000043',
  COLLECTED_NO_LISTS: '9000000000051',
} as const;

/** A seeded auction as written to the `auctions` collection (the importer's shape). */
export type SeededAuction = Pick<
  AuctionEntity,
  | 'code'
  | 'title'
  | 'address'
  | 'appraisalPrice'
  | 'phases'
  | 'currentPhase'
  | 'detailsUrl'
  | 'description'
  | 'fulfilled'
  | 'available'
  | 'updatedAt'
  // SPEC-005: what the detail collection and the list write (all optional in the schema).
  | 'propertyType'
  | 'occupancy'
  | 'rounds'
  | 'paymentMethods'
  | 'expenseRules'
  | 'detailsCollectedAt'
  | 'listSeenAt'
  | 'photos'
  | 'image'
  | 'edital'
  | 'matricula'
  | 'documentVersions'
>;

export interface CatalogOptions {
  /** How many generated auctions, besides the fixtures. */
  size: number;
  /** PRNG seed; the same seed and reference date give the same catalog. */
  seed: number;
  /**
   * The instant phase dates are spread around, read as a Brasília day. Most dates fall after it,
   * so the catalog reads as current to the search (an active auction has a future date or is an
   * online sale).
   */
  referenceDate: Date;
}

/**
 * Share of the catalog per state, in parts per thousand. Shaped like the Caixa list (heaviest in
 * RJ, SP, GO, MG, BA, RS and PE, a long tail elsewhere); every one of the 27 units has listings,
 * so the state and city filters are measured on the whole country (BR-003-08).
 */
export const STATE_WEIGHTS: Readonly<Record<string, number>> = {
  RJ: 150,
  SP: 140,
  GO: 85,
  MG: 80,
  BA: 70,
  RS: 60,
  PE: 55,
  PR: 45,
  CE: 40,
  SC: 30,
  PA: 30,
  RN: 25,
  MA: 22,
  PB: 22,
  MT: 20,
  MS: 18,
  ES: 18,
  AL: 15,
  DF: 15,
  PI: 12,
  SE: 10,
  AM: 10,
  TO: 8,
  RO: 6,
  AP: 5,
  AC: 5,
  RR: 4,
};

/** A few public city names per state; the first is the capital and carries the most listings. */
const CITIES: Readonly<Record<string, readonly string[]>> = {
  AC: ['Rio Branco', 'Cruzeiro do Sul'],
  AL: ['Maceió', 'Arapiraca', 'Rio Largo'],
  AM: ['Manaus', 'Parintins'],
  AP: ['Macapá', 'Santana'],
  BA: ['Salvador', 'Feira de Santana', 'Camaçari', 'Lauro de Freitas', 'Vitória da Conquista'],
  CE: ['Fortaleza', 'Caucaia', 'Maracanaú', 'Juazeiro do Norte'],
  DF: ['Brasília'],
  ES: ['Vitória', 'Vila Velha', 'Serra', 'Cariacica'],
  GO: ['Goiânia', 'Aparecida de Goiânia', 'Anápolis', 'Valparaíso de Goiás', 'Luziânia'],
  MA: ['São Luís', 'Imperatriz', 'São José de Ribamar'],
  MG: ['Belo Horizonte', 'Contagem', 'Uberlândia', 'Juiz de Fora', 'Betim', 'Montes Claros'],
  MS: ['Campo Grande', 'Dourados', 'Três Lagoas'],
  MT: ['Cuiabá', 'Várzea Grande', 'Rondonópolis', 'Sinop'],
  PA: ['Belém', 'Ananindeua', 'Marabá', 'Santarém'],
  PB: ['João Pessoa', 'Campina Grande', 'Santa Rita'],
  PE: ['Recife', 'Jaboatão dos Guararapes', 'Olinda', 'Paulista', 'Caruaru'],
  PI: ['Teresina', 'Parnaíba'],
  PR: ['Curitiba', 'Londrina', 'Maringá', 'Cascavel', 'Ponta Grossa'],
  RJ: ['Rio de Janeiro', 'São Gonçalo', 'Duque de Caxias', 'Nova Iguaçu', 'Niterói'],
  RN: ['Natal', 'Parnamirim', 'Mossoró'],
  RO: ['Porto Velho', 'Ji-Paraná'],
  RR: ['Boa Vista'],
  RS: ['Porto Alegre', 'Caxias do Sul', 'Canoas', 'Pelotas', 'Santa Maria'],
  SC: ['Florianópolis', 'Joinville', 'Blumenau', 'São José'],
  SE: ['Aracaju', 'Nossa Senhora do Socorro'],
  SP: ['São Paulo', 'Guarulhos', 'Campinas', 'São Bernardo do Campo', 'Santos', 'Sorocaba'],
  TO: ['Palmas', 'Araguaína'],
};

/** Neighbourhoods per city: enough for the neighbourhood filter to have a real list. */
const NEIGHBOURHOODS_PER_CITY = 12;

/**
 * Modalities in roughly the shares the Caixa list shows: mostly online and direct sales, fewer
 * open biddings and SFI auctions. Parts per hundred.
 */
const MODALITY_WEIGHTS: ReadonlyArray<readonly [PhaseModality, number]> = [
  [PhaseModality.ONLINE_SALES, 40],
  [PhaseModality.DIRECT_ONLINE_SALES, 30],
  [PhaseModality.OPEN_BIDDING, 18],
  [PhaseModality.SFI_AUCTION, 12],
];

const KINDS = ['Casa', 'Apartamento', 'Terreno', 'Loja', 'Sobrado'] as const;

/** mulberry32: a small, fast, seeded PRNG. Returns floats in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted<T>(random: () => number, entries: ReadonlyArray<readonly [T, number]>): T {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll < 0) return value;
  }
  // Floating-point remainder: the last entry.
  const last = entries[entries.length - 1];
  if (!last) throw new Error('pickWeighted: no entries');
  return last[0];
}

function pick<T>(random: () => number, values: readonly T[]): T {
  const value = values[Math.floor(random() * values.length)];
  if (value === undefined) throw new Error('pick: no values');
  return value;
}

const STATE_ENTRIES = Object.entries(STATE_WEIGHTS);

/** BR-003-26: the Brasília calendar day of an instant, read through the IANA zone (BR-003-28). */
function brasiliaDayOf(instant: Date): { year: number; month: number; day: number } {
  const local = new TZDate(instant.getTime(), BRASILIA_TIME_ZONE);
  return { year: local.getFullYear(), month: local.getMonth() + 1, day: local.getDate() };
}

function phaseDatesFor(
  random: () => number,
  modality: PhaseModality,
  reference: Date,
): Date[] | undefined {
  // Online sales have no fixed date; the search counts them as active anyway.
  if (modality === PhaseModality.ONLINE_SALES) return undefined;
  const { year, month, day } = brasiliaDayOf(reference);
  // 1–60 days ahead; one in ten in the recent past, as the list carries until it refreshes. A
  // day past the month's end rolls over, as Date's own field arithmetic does.
  const offset = random() < 0.1 ? -1 - Math.floor(random() * 10) : 1 + Math.floor(random() * 60);
  const hours = pick(random, [9, 10, 11, 14, 15]);
  const first = brasiliaWallClockToInstant({ year, month, day: day + offset, hours });
  if (modality !== PhaseModality.SFI_AUCTION) return [first];
  // An SFI auction has a first and a second round, 15 days apart.
  const second = brasiliaWallClockToInstant({ year, month, day: day + offset + 15, hours });
  return [first, second];
}

function paymentMethodsFor(random: () => number): PaymentMethod[] {
  const methods = [PaymentMethod.OWN_RESOURCES];
  if (random() < 0.45) methods.push(PaymentMethod.FGTS);
  if (random() < 0.55) methods.push(PaymentMethod.FINANCING);
  return methods;
}

/** A 13-digit code like Caixa's, starting 1–8 (9 is reserved for the fixtures). */
export function generatedCode(index: number): string {
  return `${1 + (index % 8)}${String(index).padStart(12, '0')}`;
}

/** The instant of `hours`:00 Brasília, `offsetDays` Brasília days from the reference's day. */
function brasiliaInstantAt(reference: Date, offsetDays: number, hours: number): Date {
  const { year, month, day } = brasiliaDayOf(reference);
  return brasiliaWallClockToInstant({ year, month, day: day + offsetDays, hours });
}

const DAY_MS = 86_400_000;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** SC-18: a storage key as the importer builds it (copyKey); seeded codes are always safe. */
function seededKey(
  kind: Parameters<typeof copyKey>[0],
  code: string,
  hash: string,
  extension: string,
): string {
  const key = copyKey(kind, code, hash, extension);
  if (key === null) throw new Error(`Unsafe seeded property code: ${code}`);
  return key;
}

/**
 * Obviously fake gallery photos, never fetched: no E2E spec has network access to them (TS-27).
 * Stored as the importer stores them: our copy, with a public URL (BR-004-22).
 */
function photosFor(code: string, count: number, at: Date): AuctionFile[] {
  return Array.from({ length: count }, (_, index) => ({
    originalUrl: `https://example.test/caixa/${code}/${index + 1}.jpg`,
    // SC-18: the importer's key layout, with a deterministic content hash (stable across runs).
    storageKey: seededKey('PHOTO', code, sha256Hex(`photo:${code}:${index + 1}`), 'jpg'),
    publicUrl: `https://files.farol.test/photos/${code}/${index + 1}.jpg`,
    mimeType: 'image/jpeg',
    size: 120_000 + index,
    uploadedAt: at,
  }));
}

interface SeededDocuments {
  edital: AuctionFile;
  matricula: AuctionFile | null;
  documentVersions: StoredDocumentVersion[];
}

/**
 * The edital (public copy) and, when asked, the matrícula (private copy, SC-18: no public URL) of
 * a property, with their versions (BR-004-30). Fake files: nothing is stored behind the keys.
 */
function documentsFor(code: string, at: Date, withMatricula: boolean): SeededDocuments {
  const edital: AuctionFile = {
    originalUrl: `https://example.test/caixa/editais/${code}.pdf`,
    storageKey: seededKey('EDITAL', code, sha256Hex(`edital:${code}`), 'pdf'),
    publicUrl: `https://files.farol.test/editais/${code}.pdf`,
    mimeType: 'application/pdf',
    size: 250_000,
    uploadedAt: at,
    contentHash: sha256Hex(`edital:${code}`),
  };
  const matricula: AuctionFile | null = withMatricula
    ? {
        originalUrl: `https://example.test/caixa/matriculas/${code}.pdf`,
        storageKey: seededKey('MATRICULA', code, sha256Hex(`matricula:${code}`), 'pdf'),
        mimeType: 'application/pdf',
        size: 180_000,
        uploadedAt: at,
        contentHash: sha256Hex(`matricula:${code}`),
      }
    : null;
  const versions: StoredDocumentVersion[] = [
    {
      kind: 'EDITAL',
      file: edital,
      sourceUrl: edital.originalUrl,
      contentHash: sha256Hex(`edital:${code}`),
      retrievedAt: at,
      checkedAt: at,
      publishedAt: null,
    },
  ];
  if (matricula) {
    versions.push({
      kind: 'MATRICULA',
      file: matricula,
      sourceUrl: matricula.originalUrl,
      contentHash: sha256Hex(`matricula:${code}`),
      retrievedAt: at,
      checkedAt: at,
      publishedAt: null,
    });
  }
  return { edital, matricula, documentVersions: versions };
}

const SAMPLE_EXPENSE_RULES: readonly ExpenseRule[] = [
  { type: 'Condomínio', description: 'Responsabilidade do comprador a partir da venda' },
  { type: 'Tributos', description: 'IPTU devido até a venda: responsabilidade da Caixa' },
];

/** The rounds a collected property of this modality has (BR-004-13), prices as Decimals. */
function roundsFor(
  modality: PhaseModality,
  phaseDates: readonly Date[] | undefined,
  minimumPrice: Decimal,
  extraDate: Date,
): Round[] {
  switch (modality) {
    case PhaseModality.SFI_AUCTION: {
      const [first, second] = phaseDates ?? [];
      if (!first || !second) return [];
      return [
        { label: '1º Leilão', minimumPrice, date: first },
        // The 2nd round is cheaper: 85% of the 1st's price.
        {
          label: '2º Leilão',
          minimumPrice: minimumPrice.mul('0.85').toDecimalPlaces(2),
          date: second,
        },
      ];
    }
    case PhaseModality.OPEN_BIDDING:
      return phaseDates?.[0] ? [{ label: 'Licitação', minimumPrice, date: phaseDates[0] }] : [];
    case PhaseModality.ONLINE_SALES:
      // The list dates no online sale; its detail page does.
      return [{ label: 'Venda Online', minimumPrice, date: extraDate }];
    case PhaseModality.DIRECT_ONLINE_SALES:
      return [{ label: 'Venda Direta', minimumPrice, date: null }];
  }
}

function generatedAuction(
  index: number,
  random: () => number,
  detail: () => number,
  reference: Date,
): SeededAuction {
  const state = pickWeighted(random, STATE_ENTRIES);
  const cities = CITIES[state] ?? [state];
  // The capital carries about half of a state's listings.
  const city = random() < 0.5 ? (cities[0] ?? state) : pick(random, cities);
  const neighborhood = `Bairro ${1 + Math.floor(random() * NEIGHBOURHOODS_PER_CITY)}`;
  const kind = pick(random, KINDS);
  const modality = pickWeighted(random, MODALITY_WEIGHTS);

  // AR-17: prices are built from whole reais and a whole-percent discount, as Decimals. E.g. an
  // appraisal of 180 000 at 63% gives a minimum price of 113 400.00.
  const appraisalReais = 60_000 + Math.floor(random() ** 2 * 1_440_000); // skewed low, as the list is
  const discountPercent = 40 + Math.floor(random() * 50); // 40–89% of the appraisal
  const appraisalPrice = new Decimal(appraisalReais).toDecimalPlaces(2);
  const minimumPrice = appraisalPrice.mul(discountPercent).div(100).toDecimalPlaces(2);

  const phaseDates = phaseDatesFor(random, modality, reference);
  const listPaymentMethods = paymentMethodsFor(random);
  const street = `Rua Exemplo ${1 + (index % 500)}, ${1 + Math.floor(random() * 2000)}`;
  const zipcode = `${10_000 + Math.floor(random() * 89_999)}-000`;

  // SPEC-005 fields come from their own stream, so the fields above keep their values.
  // 85% of the properties have had their detail page collected (BR-004-11); the rest are pending:
  // every detail field unknown (BR-004-15, BR-005-22).
  const collected = detail() < 0.85;
  const collectedDaysAgo = Math.floor(detail() * 7);
  const paymentRoll = detail();
  const occupancyRoll = detail();
  const rulesRoll = detail();
  const photosRoll = detail();
  const documentsRoll = detail();
  const onlineSaleDay = 1 + Math.floor(detail() * 60);

  // Caixa published no payment method on 8% of the collected ones: [] (not null).
  const paymentMethods: PaymentMethod[] | undefined = !collected
    ? undefined
    : paymentRoll < 0.08
      ? []
      : listPaymentMethods;
  const rounds = roundsFor(
    modality,
    phaseDates,
    minimumPrice,
    brasiliaInstantAt(reference, onlineSaleDay, 10),
  );
  // BR-004-07: the list's price is that of the round running when the list was made, so an SFI
  // auction whose 1st round is over lists the 2nd's price, agreeing with the current price.
  const running = currentRound(rounds, reference);
  const phase: Phase = {
    modality,
    minimumPrice: (running ? roundPrice(running) : null) ?? minimumPrice,
    phaseDates,
  };
  if (paymentMethods !== undefined) phase.paymentMethods = paymentMethods;
  const stored = toStoredPhase(phase);

  const auction: SeededAuction = {
    code: generatedCode(index),
    title: `${kind} em ${neighborhood}, ${city}/${state}`,
    address: { street, neighborhood, city, state, zipcode },
    appraisalPrice: toDecimal128(appraisalPrice),
    phases: [stored],
    currentPhase: stored,
    detailsUrl: null,
    description: `${kind} gerado para o catálogo de referência (SPEC-003 BR-003-08).`,
    fulfilled: true,
    available: true,
    updatedAt: reference,
    listSeenAt: reference,
    detailsCollectedAt: null,
    // The list applier writes the type on insert (BR-004-15), so a pending property has it.
    propertyType: kind,
  };
  if (!collected) return auction;

  auction.detailsCollectedAt = new Date(reference.getTime() - collectedDaysAgo * DAY_MS);
  // About one in five collected properties does not say whether it is occupied (null, BR-004-15).
  auction.occupancy = occupancyRoll < 0.2 ? null : occupancyRoll < 0.6 ? 'OCCUPIED' : 'UNOCCUPIED';
  auction.paymentMethods = paymentMethods ?? [];
  // 15% have no expense rule published: [] (not null).
  auction.expenseRules = rulesRoll < 0.15 ? [] : SAMPLE_EXPENSE_RULES.map((rule) => ({ ...rule }));
  auction.rounds = rounds.map(toStoredRound);
  if (photosRoll < 0.6) {
    const photos = photosFor(auction.code, 3, auction.detailsCollectedAt);
    auction.photos = photos;
    auction.image = photos[0] ?? null;
  }
  if (documentsRoll < 0.1) {
    const documents = documentsFor(auction.code, auction.detailsCollectedAt, documentsRoll < 0.05);
    auction.edital = documents.edital;
    auction.matricula = documents.matricula;
    auction.documentVersions = documents.documentVersions;
  }
  return auction;
}

interface FixtureSpec {
  code: string;
  kind: string;
  neighborhood: string;
  city: string;
  state: string;
  zipcode: string;
  modality: PhaseModality;
  appraisal: string;
  /** The list's price: the one of the round running when the list was made. */
  listPrice: string;
  phaseDates?: Date[];
  rounds?: Round[];
  paymentMethods?: PaymentMethod[];
  occupancy?: Occupancy | null;
  expenseRules?: ExpenseRule[];
  /** Absent: details pending. */
  detailsCollectedAt?: Date;
  listSeenAt: Date;
  available?: boolean;
  photos?: number;
  /** The Caixa listing the page links to (AC-19): a fake `.test` address, never a real one. */
  detailsUrl?: string;
  documents?: 'edital' | 'edital+matricula';
  description?: string;
}

function fixtureAuction(spec: FixtureSpec, reference: Date): SeededAuction {
  const phase: Phase = {
    modality: spec.modality,
    minimumPrice: new Decimal(spec.listPrice),
    phaseDates: spec.phaseDates,
  };
  if (spec.paymentMethods !== undefined) phase.paymentMethods = spec.paymentMethods;
  const stored = toStoredPhase(phase);
  const auction: SeededAuction = {
    code: spec.code,
    title: `${spec.kind} de referência E2E em ${spec.neighborhood}, ${spec.city}/${spec.state}`,
    address: {
      street: 'Rua Exemplo 1, 100',
      neighborhood: spec.neighborhood,
      city: spec.city,
      state: spec.state,
      zipcode: spec.zipcode,
    },
    appraisalPrice: toDecimal128(new Decimal(spec.appraisal)),
    phases: [stored],
    currentPhase: stored,
    detailsUrl: spec.detailsUrl ?? null,
    description:
      spec.description ?? `${spec.kind} fixo do catálogo de referência (SPEC-005 E2E fixtures).`,
    fulfilled: true,
    available: spec.available ?? true,
    updatedAt: spec.listSeenAt,
    listSeenAt: spec.listSeenAt,
    detailsCollectedAt: spec.detailsCollectedAt ?? null,
    // As on a generated property: the list writes the type, collected or not (BR-004-15).
    propertyType: spec.kind,
  };
  if (spec.occupancy !== undefined) auction.occupancy = spec.occupancy;
  if (spec.rounds !== undefined) auction.rounds = spec.rounds.map(toStoredRound);
  if (spec.paymentMethods !== undefined) auction.paymentMethods = spec.paymentMethods;
  if (spec.expenseRules !== undefined) auction.expenseRules = spec.expenseRules;
  const at = spec.detailsCollectedAt ?? reference;
  if (spec.photos) {
    const photos = photosFor(spec.code, spec.photos, at);
    auction.photos = photos;
    auction.image = photos[0] ?? null;
  }
  if (spec.documents) {
    const documents = documentsFor(spec.code, at, spec.documents === 'edital+matricula');
    auction.edital = documents.edital;
    auction.matricula = documents.matricula;
    auction.documentVersions = documents.documentVersions;
  }
  return auction;
}

/** The fixed auctions of FIXTURE_AUCTIONS (which AC each serves is documented there). */
export function fixtureAuctions(reference: Date): SeededAuction[] {
  // "26/01/2026 - 10h00" as Caixa publishes it: 13:00 UTC (BR-003-25).
  const tenAm = brasiliaWallClockToInstant({ year: 2026, month: 1, day: 26, hours: 10 });
  const at = (offsetDays: number, hours = 10) => brasiliaInstantAt(reference, offsetDays, hours);
  const natal = { city: 'Natal', state: 'RN', zipcode: '59000-000' } as const;
  const fgtsFinancing = [PaymentMethod.FGTS, PaymentMethod.FINANCING];
  const rules = SAMPLE_EXPENSE_RULES.map((rule) => ({ ...rule }));

  const specs: FixtureSpec[] = [
    {
      // The published date, as the list gives it, with the details not collected: no round, so the
      // property stays active (BR-004-16) however long ago 26/01/2026 is, and its page stays the
      // typical one the axe, 360 px and performance runs open. The page must show the date in
      // Brasília time (AC-22).
      code: FIXTURE_AUCTIONS.BRASILIA_TEN_AM,
      kind: 'Casa',
      neighborhood: 'Bairro 1',
      city: 'Rio de Janeiro',
      state: 'RJ',
      zipcode: '20000-000',
      modality: PhaseModality.SFI_AUCTION,
      appraisal: '250000.00',
      listPrice: '180000.00',
      phaseDates: [tenAm],
      listSeenAt: reference,
      description: 'Imóvel fixo do catálogo de referência, publicado para 26/01/2026 - 10h00.',
    },
    {
      code: FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING,
      kind: 'Casa',
      neighborhood: 'Bairro 1',
      ...natal,
      modality: PhaseModality.SFI_AUCTION,
      appraisal: '200000.00',
      listPrice: '120000.00',
      phaseDates: [at(10), at(25)],
      rounds: [
        { label: '1º Leilão', minimumPrice: new Decimal('120000.00'), date: at(10) },
        { label: '2º Leilão', minimumPrice: new Decimal('100000.00'), date: at(25) },
      ],
      paymentMethods: fgtsFinancing,
      occupancy: 'UNOCCUPIED',
      expenseRules: rules,
      detailsCollectedAt: reference,
      listSeenAt: reference,
      photos: 3,
      documents: 'edital+matricula',
      // TS-07: the link is never followed in the E2E stack (its scraper is off); a `.test` host
      // cannot resolve, so nothing real is reached.
      detailsUrl: `https://caixa.example.test/imovel/${FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING}`,
    },
    {
      code: FIXTURE_AUCTIONS.RN_PARNAMIRIM_FGTS_ONLY,
      kind: 'Casa',
      neighborhood: 'Bairro 2',
      city: 'Parnamirim',
      state: 'RN',
      zipcode: '59140-000',
      modality: PhaseModality.OPEN_BIDDING,
      appraisal: '200000.00',
      listPrice: '130000.00',
      phaseDates: [at(20, 14)],
      rounds: [{ label: 'Licitação', minimumPrice: new Decimal('130000.00'), date: at(20, 14) }],
      paymentMethods: [PaymentMethod.FGTS],
      occupancy: 'OCCUPIED',
      expenseRules: rules,
      detailsCollectedAt: reference,
      listSeenAt: reference,
    },
    {
      // Details pending, so the API says "unknown" (null) for the payment methods: it cannot say
      // so for a collected property, where an unwritten list means "none published".
      code: FIXTURE_AUCTIONS.RN_NATAL_PAYMENTS_UNKNOWN,
      kind: 'Casa',
      neighborhood: 'Bairro 3',
      ...natal,
      modality: PhaseModality.DIRECT_ONLINE_SALES,
      appraisal: '200000.00',
      listPrice: '110000.00',
      listSeenAt: reference,
    },
    {
      code: FIXTURE_AUCTIONS.RN_NATAL_OCCUPANCY_UNKNOWN,
      kind: 'Casa',
      neighborhood: 'Bairro 1',
      ...natal,
      modality: PhaseModality.OPEN_BIDDING,
      appraisal: '200000.00',
      listPrice: '140000.00',
      phaseDates: [at(30)],
      rounds: [{ label: 'Licitação', minimumPrice: new Decimal('140000.00'), date: at(30) }],
      paymentMethods: fgtsFinancing,
      occupancy: null,
      expenseRules: rules,
      detailsCollectedAt: reference,
      listSeenAt: reference,
    },
    {
      // AC-11: 39,90% off, next to the 40,00% one: (200000 - 120200) / 200000 = 0.399.
      code: FIXTURE_AUCTIONS.RN_NATAL_DISCOUNT_39_9,
      kind: 'Casa',
      neighborhood: 'Bairro 1',
      ...natal,
      modality: PhaseModality.OPEN_BIDDING,
      appraisal: '200000.00',
      listPrice: '120200.00',
      phaseDates: [at(35)],
      rounds: [{ label: 'Licitação', minimumPrice: new Decimal('120200.00'), date: at(35) }],
      paymentMethods: [PaymentMethod.OWN_RESOURCES],
      occupancy: 'UNOCCUPIED',
      expenseRules: rules,
      detailsCollectedAt: reference,
      listSeenAt: reference,
    },
    {
      // AC-12: the 1st round (R$ 192.622,00) ended yesterday at 10h00; the 2nd (R$ 140.000,00)
      // is running; the list's price is the running round's.
      code: FIXTURE_AUCTIONS.SFI_SECOND_ROUND_CURRENT,
      kind: 'Apartamento',
      neighborhood: 'Bairro 4',
      city: 'São Paulo',
      state: 'SP',
      zipcode: '01000-000',
      modality: PhaseModality.SFI_AUCTION,
      appraisal: '250000.00',
      listPrice: '140000.00',
      phaseDates: [at(-1), at(14)],
      rounds: [
        { label: '1º Leilão', minimumPrice: new Decimal('192622.00'), date: at(-1) },
        { label: '2º Leilão', minimumPrice: new Decimal('140000.00'), date: at(14) },
      ],
      paymentMethods: [PaymentMethod.OWN_RESOURCES, PaymentMethod.FINANCING],
      occupancy: 'OCCUPIED',
      expenseRules: rules,
      detailsCollectedAt: reference,
      listSeenAt: reference,
    },
    {
      // AC-12, the other half: the 1st round (R$ 192.622,00) ends in 2 days and is the current one;
      // the list's price is its price (BR-004-07).
      code: FIXTURE_AUCTIONS.SFI_FIRST_ROUND_RUNNING,
      kind: 'Apartamento',
      neighborhood: 'Bairro 7',
      city: 'São Paulo',
      state: 'SP',
      zipcode: '01000-000',
      modality: PhaseModality.SFI_AUCTION,
      appraisal: '250000.00',
      listPrice: '192622.00',
      phaseDates: [at(2), at(17)],
      rounds: [
        { label: '1º Leilão', minimumPrice: new Decimal('192622.00'), date: at(2) },
        { label: '2º Leilão', minimumPrice: new Decimal('140000.00'), date: at(17) },
      ],
      paymentMethods: [PaymentMethod.OWN_RESOURCES, PaymentMethod.FINANCING],
      occupancy: 'UNOCCUPIED',
      expenseRules: rules,
      detailsCollectedAt: reference,
      listSeenAt: reference,
    },
    {
      // AC-17, AC-18: nothing of the detail page is known yet; no photo, no round, no document.
      code: FIXTURE_AUCTIONS.DETAILS_PENDING,
      kind: 'Casa',
      neighborhood: 'Bairro 5',
      city: 'Rio de Janeiro',
      state: 'RJ',
      zipcode: '20000-000',
      modality: PhaseModality.ONLINE_SALES,
      appraisal: '180000.00',
      listPrice: '100000.00',
      listSeenAt: reference,
    },
    {
      // The one round collected ended 5 days before the reference and the property is still
      // available: no longer active (BR-004-16, AC-13's end state without a moving clock).
      code: FIXTURE_AUCTIONS.PAST_ROUND,
      kind: 'Casa',
      neighborhood: 'Bairro 7',
      city: 'Niterói',
      state: 'RJ',
      zipcode: '24000-000',
      modality: PhaseModality.OPEN_BIDDING,
      appraisal: '200000.00',
      listPrice: '140000.00',
      phaseDates: [at(-5)],
      rounds: [{ label: 'Licitação', minimumPrice: new Decimal('140000.00'), date: at(-5) }],
      paymentMethods: [PaymentMethod.OWN_RESOURCES],
      occupancy: 'OCCUPIED',
      expenseRules: rules,
      detailsCollectedAt: reference,
      listSeenAt: reference,
    },
    {
      // AC-20: dropped from the list 30 days before the reference; its last known data stays.
      code: FIXTURE_AUCTIONS.UNAVAILABLE_30_DAYS,
      kind: 'Casa',
      neighborhood: 'Bairro 6',
      city: 'Niterói',
      state: 'RJ',
      zipcode: '24000-000',
      modality: PhaseModality.OPEN_BIDDING,
      appraisal: '150000.00',
      listPrice: '90000.00',
      phaseDates: [at(-45)],
      rounds: [{ label: 'Licitação', minimumPrice: new Decimal('90000.00'), date: at(-45) }],
      paymentMethods: [PaymentMethod.OWN_RESOURCES],
      occupancy: 'UNOCCUPIED',
      expenseRules: rules,
      detailsCollectedAt: new Date(reference.getTime() - 40 * DAY_MS),
      listSeenAt: new Date(reference.getTime() - 30 * DAY_MS),
      available: false,
      photos: 2,
      documents: 'edital+matricula',
    },
    {
      // AC-15: the only property of its Natal neighbourhood, and not for sale any more.
      code: FIXTURE_AUCTIONS.RN_NATAL_INACTIVE_NEIGHBOURHOOD,
      kind: 'Casa',
      neighborhood: 'Bairro Inativo',
      ...natal,
      modality: PhaseModality.OPEN_BIDDING,
      appraisal: '180000.00',
      listPrice: '100000.00',
      phaseDates: [at(-20)],
      rounds: [{ label: 'Licitação', minimumPrice: new Decimal('100000.00'), date: at(-20) }],
      paymentMethods: [PaymentMethod.OWN_RESOURCES],
      occupancy: 'UNOCCUPIED',
      expenseRules: rules,
      detailsCollectedAt: new Date(reference.getTime() - 25 * DAY_MS),
      listSeenAt: new Date(reference.getTime() - 5 * DAY_MS),
      available: false,
    },
    {
      // BR-005-22: collected, with an empty list of each: "none published", not "unknown".
      code: FIXTURE_AUCTIONS.COLLECTED_NO_LISTS,
      kind: 'Casa',
      neighborhood: 'Bairro 8',
      city: 'Niterói',
      state: 'RJ',
      zipcode: '24000-000',
      modality: PhaseModality.DIRECT_ONLINE_SALES,
      appraisal: '160000.00',
      listPrice: '100000.00',
      rounds: [{ label: 'Venda Direta', minimumPrice: new Decimal('100000.00'), date: null }],
      paymentMethods: [],
      occupancy: 'OCCUPIED',
      expenseRules: [],
      detailsCollectedAt: reference,
      listSeenAt: reference,
    },
  ];
  return specs.map((spec) => fixtureAuction(spec, reference));
}

/**
 * The whole catalog: the fixtures, then `size` generated auctions. Lazy, so a full-size seed
 * never holds every document in memory at once.
 */
export function* referenceCatalog(options: CatalogOptions): Generator<SeededAuction> {
  if (!Number.isInteger(options.size) || options.size < 0) {
    throw new Error('referenceCatalog: size must be a non-negative integer');
  }
  yield* fixtureAuctions(options.referenceDate);
  const random = seededRandom(options.seed);
  for (let index = 1; index <= options.size; index += 1) {
    // A stream of its own per auction, so the SPEC-005 fields never shift the older ones.
    const detail = seededRandom(Math.imul(options.seed + 1, 7919) + Math.imul(index, 104_729));
    yield generatedAuction(index, random, detail, options.referenceDate);
  }
}
