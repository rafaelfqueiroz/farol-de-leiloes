// SPEC-005 BR-005-10, DL-004-06, DL-004-07: the search computes the current round, the current minimum
// price, the discount and the current round's date IN MONGODB (utils/auction-search.ts); the domain
// computes them in memory (domain/rounds.ts, through toAuction). They are ONE rule with two forms, and
// this spec holds them equal over many generated stored shapes and instants, boundary instants
// included (a round ending exactly at "now" has passed), against a real MongoDB under the production
// setting (sanitizeFilter on, SC-10). Generation is seeded: the same shapes on every run (TS-06).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, type TestingModule } from '@nestjs/testing';
import { Types, type Model } from 'mongoose';
import { toAuction } from '../../src/auctions/auction.mapper.js';
import { currentRound } from '../../src/auctions/domain/rounds.js';
import { fromStoredRound } from '../../src/auctions/auction.mapper.js';
import { AuctionResponseDto } from '../../src/auctions/dto/auction-response.dto.js';
import type { AuctionRecord } from '../../src/auctions/interfaces/auction.interface.js';
import { AuctionEntity, AuctionSchema } from '../../src/auctions/schemas/auction.schema.js';
import { activeAuctionFilter } from '../../src/auctions/utils/auction-filters.js';
import { computedFieldStages } from '../../src/auctions/utils/auction-search.js';
import { fromDecimal128OrNull } from '../../src/common/money/decimal128.js';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import { Decimal } from '../../src/common/money/money.js';
import { useTestDatabase } from '../support/test-database.js';

const d128 = (value: string) => Types.Decimal128.fromString(value);

/** The instants a round can end at, and the instants "now" is read at: they overlap on purpose. */
const BASE = Date.parse('2026-03-10T13:00:00.000Z'); // 10h00 Brasília of the day D
const HOUR = 3_600_000;
const OFFSETS_MS = [-7 * 24 * HOUR, -HOUR, -1, 0, 1, HOUR, 24 * HOUR, 7 * 24 * HOUR];
const DATES = OFFSETS_MS.map((offset) => new Date(BASE + offset));
const NOWS = [
  ...DATES,
  new Date(BASE + 30 * 24 * HOUR), // after every date
  new Date(BASE - 30 * 24 * HOUR), // before every date
];

const PRICES = [
  '0',
  '0.01',
  '1',
  '99999.99',
  '120000',
  '140000.50',
  '192622',
  '250000',
  '333333.33',
];
const APPRAISALS = [null, '0', '0.00', '1', '3', '100000', '250000', '333333.33', '999999999.99'];

/** A small deterministic generator (mulberry32): no Math.random, so no flaky shape. */
function generator(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max: number) => Math.floor(next() * max);
  const pick = <T>(list: readonly T[]): T => list[int(list.length)] as T;
  return { int, pick, chance: (probability: number) => next() < probability };
}

function generate(count: number) {
  const random = generator(20260310);
  return Array.from({ length: count }, (_, index) => {
    const rounds = Array.from({ length: random.int(4) }, (_unused, position) => ({
      label: `R${position}`,
      minimumPrice: random.chance(0.7) ? d128(random.pick(PRICES)) : null,
      // null = open-ended (BR-004-13). An ABSENT `date` key is a shape the importer never writes,
      // but the pipeline reads both as no date (`$ifNull`), so some rounds omit the key.
      ...(random.chance(0.2)
        ? random.chance(0.5)
          ? { date: null }
          : {}
        : { date: random.pick(DATES) }),
      ...(random.chance(0.3) ? { listPrice: d128(random.pick(PRICES)) } : {}),
    }));
    // A modality change appends a phase: 1 to 3 phases with DIFFERENT prices (or none), so reading
    // the first instead of the last, or `phases` instead of `currentPhase`, changes the answer.
    const phases = Array.from({ length: random.chance(0.05) ? 0 : 1 + random.int(3) }, () => ({
      modality: 'SFI_AUCTION',
      minimumPrice: random.chance(0.8) ? d128(random.pick(PRICES)) : null,
    }));
    // `currentPhase`: absent, null, the last phase, or another one (a null price included): when it
    // is an object it is the list's price, even with no price; otherwise the last phase stands.
    const kind = random.int(10);
    const currentPhase =
      kind < 2
        ? undefined // absent
        : kind === 2
          ? null
          : kind < 6
            ? phases[phases.length - 1]
            : kind < 8
              ? (phases[0] ?? { modality: 'SFI_AUCTION', minimumPrice: null })
              : { modality: 'SFI_AUCTION', minimumPrice: null };
    const appraisal = random.pick(APPRAISALS);
    return {
      code: `G${String(index).padStart(4, '0')}`,
      available: random.chance(0.9),
      // rounds absent, null and empty are all "not collected yet" (BR-004-15)
      ...(random.chance(0.15) ? {} : { rounds: random.chance(0.05) ? null : rounds }),
      appraisalPrice: appraisal === null ? null : d128(appraisal),
      phases,
      ...(currentPhase === undefined ? {} : { currentPhase }),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
  });
}

describe('the search computes what the domain computes (integration)', () => {
  const db = useTestDatabase();
  let moduleRef: TestingModule;
  let auctions: Model<AuctionEntity>;
  const docs = generate(600);

  beforeAll(async () => {
    applyMongooseDefaults();
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(db.uri),
        MongooseModule.forFeature([{ name: AuctionEntity.name, schema: AuctionSchema }]),
      ],
    }).compile();
    auctions = moduleRef.get(getModelToken(AuctionEntity.name));
    await auctions.collection.insertMany(docs.map((doc) => ({ ...doc })));
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  /** What MongoDB computed for every ACTIVE property at `now`. */
  const inMongo = async (now: Date) => {
    const rows = await auctions
      .aggregate<{
        code: string;
        _price: Types.Decimal128 | null;
        _discount: Types.Decimal128 | null;
        _date: Date | null;
      }>([{ $match: activeAuctionFilter(now) }, ...computedFieldStages(now)])
      .exec();
    return new Map(rows.map((row) => [row.code, row]));
  };

  it.each(NOWS.map((now) => [now.toISOString(), now] as const))(
    'agree on the price, the discount as shown and the round date of every property at %s',
    async (_label, now) => {
      const computed = await inMongo(now);
      const stored = await auctions.find({}).lean();
      const expectedActive: string[] = [];

      for (const doc of stored) {
        const auction = toAuction(doc as unknown as AuctionRecord, now);
        if (auction.active) expectedActive.push(doc.code);
        const row = computed.get(doc.code);
        if (!auction.active) {
          expect(row, `${doc.code} is not active`).toBeUndefined();
          continue;
        }
        expect(row, `${doc.code} is active`).toBeDefined();

        // The current minimum price: equal as Decimals, absent where the domain has none.
        const price = fromDecimal128OrNull(row?._price);
        expect(price?.toFixed() ?? null, `${doc.code} price`).toBe(
          auction.currentMinimumPrice?.toFixed() ?? null,
        );

        // The discount, as the API shows it (two places, half-even): the figure the filter compares.
        const shown = new AuctionResponseDto(auction).discountPercent;
        const discount = fromDecimal128OrNull(row?._discount);
        expect(discount === null ? null : toShown(discount), `${doc.code} discount`).toBe(shown);

        // The date of the current round (null: open-ended, or no round).
        const round = currentRound((doc.rounds ?? []).map(fromStoredRound), now);
        expect(row?._date?.getTime() ?? null, `${doc.code} round date`).toBe(
          round?.date?.getTime() ?? null,
        );
      }

      expect([...computed.keys()].sort()).toEqual(expectedActive.sort());
    },
  );

  it('generated every shape the rules care about (the spec would pass vacuously without them)', async () => {
    const stored = await auctions.find({ available: true }).lean();
    const at = (now: Date) => stored.map((doc) => toAuction(doc as unknown as AuctionRecord, now));
    const all = NOWS.flatMap(at);

    expect(all.some((a) => a.currentMinimumPrice === null)).toBe(true);
    expect(all.some((a) => a.discountPercent !== null && a.discountPercent.isNegative())).toBe(
      true,
    );
    expect(all.some((a) => a.discountPercent !== null && a.discountPercent.isPositive())).toBe(
      true,
    );
    expect(all.some((a) => a.discountPercent === null && a.currentMinimumPrice !== null)).toBe(
      true,
    );
    expect(all.some((a) => a.rounds.some((round) => round.date === null))).toBe(true);
    expect(all.some((a) => a.rounds.length === 0)).toBe(true);
    // more than one phase, with `currentPhase` absent, null, another phase, or without a price
    const raw = await auctions.find({ available: true }).lean();
    const phasesOf = (doc: (typeof raw)[number]) =>
      (doc.phases ?? []) as { minimumPrice: unknown }[];
    expect(raw.some((doc) => phasesOf(doc).length >= 2)).toBe(true);
    expect(raw.some((doc) => !('currentPhase' in doc))).toBe(true);
    expect(raw.some((doc) => doc.currentPhase === null)).toBe(true);
    expect(
      raw.some(
        (doc) =>
          doc.currentPhase != null &&
          (doc.currentPhase as { minimumPrice: unknown }).minimumPrice === null &&
          phasesOf(doc).some((phase) => phase.minimumPrice !== null) &&
          (doc.rounds ?? []).length === 0,
      ),
    ).toBe(true);
    expect(
      raw.some((doc) => {
        const list = phasesOf(doc);
        return (
          list.length >= 2 &&
          String(list[0]?.minimumPrice) !== String(list[list.length - 1]?.minimumPrice)
        );
      }),
    ).toBe(true);
    // a round that ends exactly at the instant read has passed
    expect(all.some((a) => a.rounds.some((round) => round.date?.getTime() === BASE))).toBe(true);
    // a discount that is not a whole number of cents, so the rounding is exercised
    expect(
      all.some((a) => a.discountPercent !== null && !a.discountPercent.times(100).isInteger()),
    ).toBe(true);
  });

  /** Half-even to two places, as the API writes a discount. */
  function toShown(value: Decimal): string {
    return new AuctionResponseDto({
      discountPercent: value,
      phases: [],
      photoUrls: [],
      roundStandings: [],
      currentRound: null,
      documents: {
        edital: { available: false, url: null, retrievedAt: null },
        matricula: { available: false, retrievedAt: null },
      },
    } as unknown as ConstructorParameters<typeof AuctionResponseDto>[0]).discountPercent as string;
  }
});
