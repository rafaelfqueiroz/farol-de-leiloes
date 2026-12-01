// SPEC-005 BR-005-06..15: the stages of the search pipeline, one rule at a time (TS-01: no database;
// the same stages run against MongoDB in test/integration/search.spec.ts and
// test/integration/search-computed-fields.spec.ts). "Now" is a fixed instant (TS-06).
import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { DomainError } from '../../common/errors/domain-error.js';
import { Decimal } from '../../common/money/money.js';
import { AuctionSort } from '../domain/search.js';
import { activeAuctionFilter } from './auction-filters.js';
import { buildSearch, computedFieldStages, type QueryFilters, sortSpec } from './auction-search.js';

const NOW = new Date('2026-03-10T13:00:00.000Z');
const PAGE = { page: 1, pageSize: 20 };
const d128 = (value: string) => Types.Decimal128.fromString(value);

type Stage = Record<string, unknown>;
const names = (stages: unknown[]) => (stages as Stage[]).map((stage) => Object.keys(stage)[0]);

/** The indexed conditions of the first `$match`, after the active predicate. */
function indexed(filters: QueryFilters): Stage[] {
  const first = buildSearch(filters, PAGE, NOW).results[0] as { $match: { $and: Stage[] } };
  expect(first.$match.$and[0]).toEqual(activeAuctionFilter(NOW)); // BR-005-06
  return first.$match.$and.slice(1);
}

describe('buildSearch: the filters an index serves', () => {
  it('matches only active properties when no filter is set (BR-005-06)', () => {
    expect(indexed({})).toEqual([]);
  });

  it('compares the state exactly, upper-cased', () => {
    expect(indexed({ state: 'rn' })).toEqual([{ 'address.state': 'RN' }]);
  });

  it('matches the cities, neighborhoods, types and modalities by any-of over the stored text (BR-005-07)', () => {
    expect(
      indexed({
        city: ['NATAL', 'PARNAMIRIM'],
        neighborhood: 'CENTRO',
        propertyType: ['Casa'],
        modality: ['SFI_AUCTION', 'ONLINE_SALES'],
      }),
    ).toEqual([
      { 'address.city': { $in: ['NATAL', 'PARNAMIRIM'] } },
      { 'address.neighborhood': { $in: ['CENTRO'] } },
      { propertyType: { $in: ['Casa'] } },
      { 'currentPhase.modality': { $in: ['SFI_AUCTION', 'ONLINE_SALES'] } },
    ]);
  });

  it('matches a city or neighborhood as typed and in Caixa form, so saved filters keep matching', () => {
    expect(indexed({ city: ['São Gonçalo', 'NATAL'], neighborhood: 'Pajuçara' })).toEqual([
      { 'address.city': { $in: ['São Gonçalo', 'SAO GONCALO', 'NATAL'] } },
      { 'address.neighborhood': { $in: ['Pajuçara', 'PAJUCARA'] } },
    ]);
  });

  it('is exact: no pattern, so a "." or "*" typed in a city is only that character (SC-10)', () => {
    expect(indexed({ city: ['.*'] })).toEqual([{ 'address.city': { $in: ['.*'] } }]);
  });

  it('requires EVERY payment method asked, and leaves out a property whose methods are unknown (BR-005-07, BR-005-11)', () => {
    expect(indexed({ paymentMethods: ['FGTS', 'FINANCING'] })).toEqual([
      { paymentMethods: { $all: ['FGTS', 'FINANCING'] } },
    ]);
  });

  it('keeps a property of unknown occupancy: the occupancy asked, or null (BR-005-11, D-51)', () => {
    expect(indexed({ occupancy: 'UNOCCUPIED' })).toEqual([
      { occupancy: { $in: ['UNOCCUPIED', null] } },
    ]);
  });

  it('ANDs every filter together (BR-005-08)', () => {
    expect(indexed({ state: 'RN', city: ['NATAL'], propertyType: ['Casa'] })).toHaveLength(3);
  });
});

describe('buildSearch: the stages', () => {
  it('computes the fields only for the page when no price or discount filter is set', () => {
    const { results, count } = buildSearch({}, PAGE, NOW);

    expect(names(results)).toEqual([
      '$match',
      '$addFields',
      '$addFields',
      '$addFields',
      '$addFields',
      '$project',
      '$sort',
      '$skip',
      '$limit',
    ]);
    expect(names(count)).toEqual(['$match', '$count']);
  });

  it('filters on the CURRENT price, as Decimal128, null excluded by the comparison (BR-005-10, AR-17)', () => {
    const { results, count } = buildSearch(
      { minPrice: new Decimal('0'), maxPrice: new Decimal('150000') },
      PAGE,
      NOW,
    );

    expect(names(results).slice(0, 6)).toEqual([
      '$match',
      '$addFields',
      '$addFields',
      '$addFields',
      '$addFields',
      '$match',
    ]);
    expect(results[5]).toEqual({
      $match: { _price: { $gte: d128('0'), $lte: d128('150000') } },
    });
    // The count computes them too, but only because a filter needs them.
    expect(names(count)).toEqual([
      '$match',
      '$addFields',
      '$addFields',
      '$addFields',
      '$addFields',
      '$match',
      '$count',
    ]);
  });

  it('takes one bound alone', () => {
    expect(buildSearch({ maxPrice: new Decimal('10.5') }, PAGE, NOW).results[5]).toEqual({
      $match: { _price: { $lte: d128('10.5') } },
    });
    expect(buildSearch({ minPrice: new Decimal('10.5') }, PAGE, NOW).results[5]).toEqual({
      $match: { _price: { $gte: d128('10.5') } },
    });
  });

  it('filters on the discount as shown (two places, half-even) (BR-005-10)', () => {
    expect(buildSearch({ minDiscount: new Decimal('40') }, PAGE, NOW).results[5]).toEqual({
      $match: { _discount: { $gte: d128('40') } },
    });
  });

  it('combines the price and the discount in one match on the computed fields', () => {
    const match = buildSearch(
      { maxPrice: new Decimal('1'), minDiscount: new Decimal('5') },
      PAGE,
      NOW,
    ).results[5];

    expect(match).toEqual({
      $match: { _price: { $lte: d128('1') }, _discount: { $gte: d128('5') } },
    });
  });

  it('sorts a slim projection (the id, the code and the sort keys), then skips and limits the page', () => {
    const { results } = buildSearch({}, { page: 3, pageSize: 7 }, NOW);

    expect(results.slice(-4)).toEqual([
      {
        $project: {
          code: 1,
          _price: 1,
          _discount: 1,
          _date: 1,
          _noPrice: 1,
          _noDiscount: 1,
          _noDate: 1,
        },
      },
      { $sort: { _noDate: 1, _date: 1, code: 1 } },
      { $skip: 14 },
      { $limit: 7 },
    ]);
  });
});

describe('sortSpec (BR-005-12..14)', () => {
  it.each([
    [undefined, { _noDate: 1, _date: 1, code: 1 }],
    [AuctionSort.DATE_ASC, { _noDate: 1, _date: 1, code: 1 }],
    [AuctionSort.PRICE_ASC, { _noPrice: 1, _price: 1, code: 1 }],
    [AuctionSort.PRICE_DESC, { _noPrice: 1, _price: -1, code: 1 }],
    [AuctionSort.DISCOUNT_DESC, { _noDiscount: 1, _discount: -1, code: 1 }],
  ])('%s: unknown values last, the code as the tiebreak', (sort, expected) => {
    const spec = sortSpec(sort);

    expect(spec).toEqual(expected);
    expect(Object.keys(spec).slice(-1)).toEqual(['code']); // the tiebreak is the last key
    expect(Object.keys(spec)[0]).toMatch(/^_no/); // the unknown flag comes first
  });

  it('refuses a sort it does not know', () => {
    expect(() => sortSpec('newest')).toThrow(
      new DomainError('VALIDATION_FAILED', { fields: ['sort'] }),
    );
  });
});

describe('computedFieldStages (BR-004-13, BR-004-14)', () => {
  it('reads "now" as the argument, never the system clock (AR-24)', () => {
    const json = JSON.stringify(computedFieldStages(NOW));

    expect(json).toContain(NOW.toISOString());
    expect(JSON.stringify(computedFieldStages(new Date('2030-01-01T00:00:00.000Z')))).not.toBe(
      json,
    );
  });

  it('adds the round, the price, the date, the discount and the unknown flags, in that order', () => {
    const added = (computedFieldStages(NOW) as { $addFields: Stage }[]).map((stage) =>
      Object.keys(stage.$addFields),
    );

    expect(added).toEqual([
      ['_round'],
      ['_price', '_date'],
      ['_discount', '_noPrice', '_noDate'],
      ['_noDiscount'],
    ]);
  });
});

describe('buildSearch: values from a request (SC-10)', () => {
  it.each([
    ['state', { state: { $ne: null } }],
    ['city', { city: ['A', { $gt: '' }] }],
    ['neighborhood', { neighborhood: 1 }],
    ['propertyType', { propertyType: { $regex: '.' } }],
    ['modality', { modality: [null] }],
    ['paymentMethods', { paymentMethods: { $in: ['FGTS'] } }],
    ['occupancy', { occupancy: ['OCCUPIED'] }],
    ['minPrice', { minPrice: 10 }],
    ['maxPrice', { maxPrice: new Decimal(Number.POSITIVE_INFINITY) }],
    ['minDiscount', { minDiscount: '40' }],
  ])('refuses a non-text or non-Decimal %s', (field, bad) => {
    expect(() => buildSearch(bad as unknown as QueryFilters, PAGE, NOW)).toThrow(
      new DomainError('VALIDATION_FAILED', { fields: [field] }),
    );
  });
});
