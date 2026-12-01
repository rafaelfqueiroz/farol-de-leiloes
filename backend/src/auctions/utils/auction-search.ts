import type { PipelineStage } from 'mongoose';
import { DomainError } from '../../common/errors/domain-error.js';
import { caixaTextForms } from '../../common/text/caixa-text.js';
import { decimalFilter } from '../../common/mongo/query-safety.js';
import type { Decimal } from '../../common/money/money.js';
import { type PageRequest, skipOf } from '../../common/pagination/paginated.js';
import { AuctionSort } from '../domain/search.js';
import { activeAuctionFilter } from './auction-filters.js';

/**
 * SPEC-005 (public search): the filters, the order and the page of `GET /api/auctions`, built as ONE
 * aggregation pipeline (BR-005-06..15). Pure: "now" is an argument (AR-24).
 *
 * Why an aggregation. The current round, the current minimum price, the discount and the date of
 * the current round are never stored (BR-004-13, BR-004-14, DL-004-06): they depend on the instant
 * of the read. The price range (BR-005-10), the discount filter and the sorts need them in the
 * database, so they are computed here, from `rounds`, the list price and `now`, by the same rules
 * as `domain/rounds.ts` (`currentRound`, `currentMinimumPrice`, `discountPercent`).
 * `test/integration/search-computed-fields.spec.ts` holds the two equal over generated rounds and
 * instants; change one and that spec fails.
 *
 *   $match (active + the filters an index serves)
 *     -> $addFields (the computed fields) -> $match (price, discount)
 *     -> $project (slim) -> $sort (+ code) -> $skip -> $limit  ->  the page's documents, by _id
 */

/** The filters of a search, as the service takes them (the DTO validates them first, AR-34). */
export interface QueryFilters {
  /** UF, any case. */
  state?: string;
  /** BR-005-07: any-of; the stored text, exactly. */
  city?: string | string[];
  neighborhood?: string | string[];
  propertyType?: string | string[];
  modality?: string | string[];
  /** BR-005-07: the property must accept EVERY method listed. */
  paymentMethods?: string | string[];
  /** BR-005-11: a property of unknown occupancy is not excluded. */
  occupancy?: string;
  /** Bounds of the CURRENT minimum price, in reais (BR-005-10, AR-17). */
  minPrice?: Decimal;
  maxPrice?: Decimal;
  /** Minimum discount, a percentage compared as the API shows it: two places (BR-005-10). */
  minDiscount?: Decimal;
  /** BR-005-12: the order; `date_asc` when absent. */
  sort?: AuctionSort | string;
}

export interface SearchPipelines {
  /** The ids of the requested page, in order (a slim projection is what gets sorted). */
  results: PipelineStage[];
  /** `[{ total }]`, or `[]` when nothing matches. */
  count: PipelineStage[];
}

/**
 * What the page sort carries (SC-33): the id, the code and the computed sort keys, never the whole
 * document (phases, rounds, photos, description). The full documents of the page are loaded by id
 * afterwards, in this order (`AuctionsService.query`). The helper fields never leave the pipeline.
 */
const SORT_PROJECTION = {
  code: 1,
  _price: 1,
  _discount: 1,
  _date: 1,
  _noPrice: 1,
  _noDiscount: 1,
  _noDate: 1,
};

const missing = (path: string) => ({ $ifNull: [path, null] });

/** SC-10: a filter value that must be text. Anything else is a refused request, never a query. */
function stringFilter(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new DomainError('VALIDATION_FAILED', { fields: [field] });
  }
  return value;
}

/** SC-10: one or several texts; every element is checked, so no object slips in through a list. */
function stringFilters(value: unknown, field: string): string[] {
  const values: unknown[] = Array.isArray(value) ? value : [value];
  return values.map((item) => stringFilter(item, field));
}

/** The stored fields a filter reads, so every index-served filter is one `$match` condition. */
function indexedMatch(filters: QueryFilters): Record<string, unknown>[] {
  const conditions: Record<string, unknown>[] = [];
  if (filters.state) {
    conditions.push({ 'address.state': stringFilter(filters.state, 'state').toUpperCase() });
  }
  // BR-005-07: any-of over the stored text. A property whose value is unknown (null, absent)
  // matches none of them: BR-005-11 for the property type.
  const anyOf = (field: string, value: unknown, name: string, caixaText = false) => {
    if (value === undefined) return;
    const texts = stringFilters(value, name);
    conditions.push({ [field]: { $in: caixaText ? caixaTextForms(texts) : texts } });
  };
  // A city or neighborhood matches as typed and in Caixa's form, so a saved filter or an old URL
  // ("São Gonçalo", "Natal") finds what Caixa wrote ("SAO GONCALO", "NATAL").
  anyOf('address.city', filters.city, 'city', true);
  anyOf('address.neighborhood', filters.neighborhood, 'neighborhood', true);
  anyOf('propertyType', filters.propertyType, 'propertyType');
  anyOf('currentPhase.modality', filters.modality, 'modality');
  if (filters.paymentMethods !== undefined) {
    // BR-005-07, BR-005-11: `$all` needs every method; no list at all (unknown) holds none.
    conditions.push({
      paymentMethods: { $all: stringFilters(filters.paymentMethods, 'paymentMethods') },
    });
  }
  if (filters.occupancy !== undefined) {
    // BR-005-11, D-51: the property is of the occupancy asked, or its occupancy is unknown. `null`
    // in `$in` also matches an absent field.
    conditions.push({ occupancy: { $in: [stringFilter(filters.occupancy, 'occupancy'), null] } });
  }
  return conditions;
}

/**
 * BR-004-13 `currentRound`: the earliest round whose date has not passed at `now` (a date equal to
 * `now` has passed), or an open-ended one, which is after every dated round. The first of equal
 * rounds wins, as in the loop of the domain function. Null when there is none.
 */
function currentRoundExpression(now: Date) {
  const date = missing('$$this.date');
  const best = missing('$$value.date');
  const passed = { $and: [{ $ne: [date, null] }, { $lte: [date, now] }] };
  const earlier = {
    $or: [
      { $eq: ['$$value', null] },
      { $and: [{ $ne: [date, null] }, { $or: [{ $eq: [best, null] }, { $lt: [date, best] }] }] },
    ],
  };
  return {
    $reduce: {
      input: { $ifNull: ['$rounds', []] },
      initialValue: null,
      in: { $cond: [passed, '$$value', { $cond: [earlier, '$$this', '$$value'] }] },
    },
  };
}

/** The list's own price: `currentPhase`'s, or the last phase's when there is no `currentPhase`. */
const LIST_PRICE = {
  $cond: [
    { $eq: [{ $type: '$currentPhase' }, 'object'] },
    '$currentPhase.minimumPrice',
    { $let: { vars: { last: { $arrayElemAt: ['$phases', -1] } }, in: '$$last.minimumPrice' } },
  ],
};

/**
 * The computed fields (see the header): `_round` (the current round or null), `_price` (its price,
 * else the list's, BR-004-13), `_discount` (BR-004-14 as the API shows it: two places, half-even),
 * `_date` (the current round's date, null when open-ended or unknown) and the flags that put
 * unknown values last in every order (BR-005-12..14).
 */
export function computedFieldStages(now: Date): PipelineStage[] {
  const appraisal = missing('$appraisalPrice');
  return [
    { $addFields: { _round: currentRoundExpression(now) } },
    {
      $addFields: {
        _price: { $ifNull: ['$_round.listPrice', '$_round.minimumPrice', LIST_PRICE, null] },
        _date: missing('$_round.date'),
      },
    },
    {
      $addFields: {
        _discount: {
          $cond: [
            {
              $or: [
                { $eq: [appraisal, null] },
                { $eq: ['$_price', null] },
                { $eq: [appraisal, 0] },
              ],
            },
            null,
            {
              $round: [
                {
                  $multiply: [{ $divide: [{ $subtract: [appraisal, '$_price'] }, appraisal] }, 100],
                },
                2,
              ],
            },
          ],
        },
        _noPrice: { $eq: ['$_price', null] },
        _noDate: { $eq: ['$_date', null] },
      },
    },
    { $addFields: { _noDiscount: { $eq: ['$_discount', null] } } },
  ];
}

/** BR-005-12..14: every order ends with `code`, so a page never repeats or skips a property. */
export function sortSpec(sort: string | undefined): Record<string, 1 | -1> {
  switch (sort ?? AuctionSort.DATE_ASC) {
    case AuctionSort.DATE_ASC:
      return { _noDate: 1, _date: 1, code: 1 };
    case AuctionSort.PRICE_ASC:
      return { _noPrice: 1, _price: 1, code: 1 };
    case AuctionSort.PRICE_DESC:
      return { _noPrice: 1, _price: -1, code: 1 };
    case AuctionSort.DISCOUNT_DESC:
      return { _noDiscount: 1, _discount: -1, code: 1 };
    default:
      throw new DomainError('VALIDATION_FAILED', { fields: ['sort'] });
  }
}

/** BR-005-10: the filters on the computed fields; null/unknown never passes a bound. */
function computedMatch(filters: QueryFilters): Record<string, unknown> | null {
  const condition: Record<string, unknown> = {};
  if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
    const range: Record<string, unknown> = {};
    if (filters.minPrice !== undefined) range['$gte'] = decimalFilter(filters.minPrice, 'minPrice');
    if (filters.maxPrice !== undefined) range['$lte'] = decimalFilter(filters.maxPrice, 'maxPrice');
    condition['_price'] = range;
  }
  if (filters.minDiscount !== undefined) {
    condition['_discount'] = { $gte: decimalFilter(filters.minDiscount, 'minDiscount') };
  }
  return Object.keys(condition).length > 0 ? condition : null;
}

/** The stages shared by the page and the count: active, the filters, the computed ones. */
function filterStages(filters: QueryFilters, now: Date, computed: boolean): PipelineStage[] {
  // BR-005-06, BR-004-16: active = available and not past its last round, the one predicate.
  const match = { $and: [activeAuctionFilter(now), ...indexedMatch(filters)] };
  const onComputed = computedMatch(filters);
  return [
    { $match: match },
    ...(computed || onComputed ? computedFieldStages(now) : []),
    ...(onComputed ? [{ $match: onComputed }] : []),
  ];
}

export function buildSearch(filters: QueryFilters, page: PageRequest, now: Date): SearchPipelines {
  const order = sortSpec(filters.sort);
  return {
    results: [
      ...filterStages(filters, now, true),
      { $project: SORT_PROJECTION },
      { $sort: order },
      { $skip: skipOf(page) },
      { $limit: page.pageSize },
    ],
    // The count needs no computed field unless a filter on one is set.
    count: [...filterStages(filters, now, false), { $count: 'total' }],
  };
}
