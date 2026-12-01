// SPEC-005: the public search as a URL (BR-005-01..14). The page's state IS the query string, so a
// result can be shared and the back button works; this module reads it, writes its one canonical
// form and builds the call to the BFF. Pure: no React, no browser, no clock.
//
// Anything invalid in the URL is dropped, never repaired: a typed-over `?pageSize=7` is the default
// page size, not 20 by accident of rounding. Money stays a string (AR-17).
import Decimal from 'decimal.js';
import { isMoneyString } from '@/lib/money';

export const SORTS = ['date_asc', 'price_asc', 'price_desc', 'discount_desc'] as const;
export type Sort = (typeof SORTS)[number];
export const DEFAULT_SORT: Sort = 'date_asc';

export const MODALITIES = [
  'SFI_AUCTION',
  'OPEN_BIDDING',
  'DIRECT_ONLINE_SALES',
  'ONLINE_SALES',
] as const;
export type Modality = (typeof MODALITIES)[number];

export const OCCUPANCIES = ['OCCUPIED', 'UNOCCUPIED'] as const;
export type OccupancyFilter = (typeof OCCUPANCIES)[number];

export const PAYMENT_METHODS = ['OWN_RESOURCES', 'FGTS', 'FINANCING'] as const;
export type PaymentMethodFilter = (typeof PAYMENT_METHODS)[number];

export const PAGE_SIZES = [20, 40, 60] as const;
export const DEFAULT_PAGE_SIZE = 20;

/** The discount choices: 10 % to 90 %, in steps of 10. */
export const MIN_DISCOUNT_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90] as const;

/** The backend refuses a longer list (MAX_LIST_VALUES) or text (MAX_TEXT_LENGTH) with a 400. */
const MAX_LIST_VALUES = 30;
const MAX_TEXT_LENGTH = 100;

// The backend's MONEY_PATTERN (`^\d{1,15}(\.\d{1,2})?$`): lib/money's isMoneyString has no limit
// on the integer digits, the backend refuses more than 15.
const MAX_MONEY_INTEGER_DIGITS = 15;

// The backend's MAX_RESULT_WINDOW (pagination-query.dto.ts): `page x pageSize` may not pass it.
const MAX_RESULT_WINDOW = 50_000;

// The backend's UF_PATTERN.
const UF = /^[A-Za-z]{2}$/;

/**
 * What the URL can say is bounded by what the backend accepts: a text over 100 characters (or with
 * a comma, which the backend reads as a list separator) is dropped, and a list over 30 values is
 * cut to its first 30, so the call never ends in a 400 for something the person only typed over.
 */
export interface SearchState {
  /** UF, upper case. */
  state: string | null;
  city: string[];
  neighborhood: string[];
  propertyType: string[];
  modality: Modality[];
  /** The property must accept EVERY one listed. */
  paymentMethods: PaymentMethodFilter[];
  occupancy: OccupancyFilter | null;
  /** Money strings of reais (AR-17). */
  minPrice: string | null;
  maxPrice: string | null;
  minDiscount: number | null;
  sort: Sort;
  page: number;
  pageSize: number;
}

export const EMPTY_SEARCH: SearchState = {
  state: null,
  city: [],
  neighborhood: [],
  propertyType: [],
  modality: [],
  paymentMethods: [],
  occupancy: null,
  minPrice: null,
  maxPrice: null,
  minDiscount: null,
  sort: DEFAULT_SORT,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
};

type ParamSource =
  URLSearchParams | { getAll(name: string): string[]; get(name: string): string | null };

function textList(source: ParamSource, name: string): string[] {
  const seen = new Set<string>();
  for (const raw of source.getAll(name)) {
    const value = raw.trim();
    // the backend splits a list value on commas, so a name with one would become two names
    if (value !== '' && value.length <= MAX_TEXT_LENGTH && !value.includes(',')) seen.add(value);
  }
  return [...seen].slice(0, MAX_LIST_VALUES);
}

function enumList<T extends string>(source: ParamSource, name: string, allowed: readonly T[]): T[] {
  const picked = new Set(source.getAll(name).filter((v): v is T => allowed.includes(v as T)));
  // the enum's own order, so the same choice always gives the same URL
  return allowed.filter((v) => picked.has(v));
}

function enumOne<T extends string>(
  source: ParamSource,
  name: string,
  allowed: readonly T[],
): T | null {
  const value = source.get(name);
  return value !== null && allowed.includes(value as T) ? (value as T) : null;
}

function money(source: ParamSource, name: string): string | null {
  const value = source.get(name);
  if (value === null || !isMoneyString(value)) return null;
  return (value.split('.')[0] ?? '').length <= MAX_MONEY_INTEGER_DIGITS ? value : null;
}

/** A minimum above the maximum is a 400 at the backend: both are dropped, none is guessed (BR-005-10). */
function priceRange(min: string | null, max: string | null): [string | null, string | null] {
  // Decimal, never Number (AR-17)
  return min !== null && max !== null && new Decimal(min).gt(max) ? [null, null] : [min, max];
}

/** A whole number in its plain form ("2", not "02", "2.0" or "2e0"); null for anything else. */
function wholeNumber(value: string | null): number | null {
  return value !== null && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null;
}

/** The search a URL asks for; whatever is invalid is dropped. */
export function parseSearchParams(source: ParamSource): SearchState {
  const uf = source.get('state');
  const discount = wholeNumber(source.get('minDiscount'));
  const pageSizeValue = wholeNumber(source.get('pageSize'));
  const pageSize =
    pageSizeValue !== null && (PAGE_SIZES as readonly number[]).includes(pageSizeValue)
      ? pageSizeValue
      : DEFAULT_PAGE_SIZE;
  const page = wholeNumber(source.get('page')) ?? 1;
  const [minPrice, maxPrice] = priceRange(money(source, 'minPrice'), money(source, 'maxPrice'));
  return {
    state: uf !== null && UF.test(uf) ? uf.toUpperCase() : null,
    city: textList(source, 'city'),
    neighborhood: textList(source, 'neighborhood'),
    propertyType: textList(source, 'propertyType'),
    modality: enumList(source, 'modality', MODALITIES),
    paymentMethods: enumList(source, 'paymentMethods', PAYMENT_METHODS),
    occupancy: enumOne(source, 'occupancy', OCCUPANCIES),
    minPrice,
    maxPrice,
    minDiscount:
      discount !== null && (MIN_DISCOUNT_STEPS as readonly number[]).includes(discount)
        ? discount
        : null,
    sort: enumOne(source, 'sort', SORTS) ?? DEFAULT_SORT,
    // past the backend's result window the page is dropped, not clamped
    page: page * pageSize > MAX_RESULT_WINDOW ? 1 : page,
    pageSize,
  };
}

function filterEntries(search: SearchState): [string, string][] {
  const entries: [string, string][] = [];
  if (search.state) entries.push(['state', search.state]);
  for (const value of search.city) entries.push(['city', value]);
  for (const value of search.neighborhood) entries.push(['neighborhood', value]);
  for (const value of search.propertyType) entries.push(['propertyType', value]);
  for (const value of search.modality) entries.push(['modality', value]);
  for (const value of search.paymentMethods) entries.push(['paymentMethods', value]);
  if (search.occupancy) entries.push(['occupancy', search.occupancy]);
  if (search.minPrice) entries.push(['minPrice', search.minPrice]);
  if (search.maxPrice) entries.push(['maxPrice', search.maxPrice]);
  if (search.minDiscount !== null) entries.push(['minDiscount', String(search.minDiscount)]);
  return entries;
}

/**
 * The canonical query string of the page's URL, without the `?`: defaults omitted, one key per
 * value, always in the same order, so one search has one URL.
 */
export function toPageQuery(search: SearchState): string {
  const params = new URLSearchParams(filterEntries(search));
  if (search.sort !== DEFAULT_SORT) params.append('sort', search.sort);
  if (search.pageSize !== DEFAULT_PAGE_SIZE) params.append('pageSize', String(search.pageSize));
  if (search.page > 1) params.append('page', String(search.page));
  return params.toString();
}

/** The query of the call to `/api/search`: every filter, plus the sort and the page, always. */
export function toApiQuery(search: SearchState): string {
  const params = new URLSearchParams(filterEntries(search));
  params.append('sort', search.sort);
  params.append('page', String(search.page));
  params.append('pageSize', String(search.pageSize));
  return params.toString();
}

/**
 * The cities and neighborhoods only mean something inside their state and cities (BR-005-09): a
 * different state drops both, and a change of the city list keeps only the neighborhoods the
 * caller says still belong to it (`neighborhoodsOf`, the lookup for the new cities), or none.
 */
function keepDependents(
  before: SearchState,
  next: SearchState,
  change: Partial<SearchState>,
  neighborhoodsOf: readonly string[] | undefined,
): SearchState {
  let result = next;
  if (next.state !== before.state) {
    result = {
      ...result,
      city: 'city' in change ? result.city : [],
      neighborhood: 'neighborhood' in change ? result.neighborhood : [],
    };
  }
  const cityChanged =
    result.city.length !== before.city.length || result.city.some((v, i) => v !== before.city[i]);
  if (cityChanged) {
    const valid = new Set(neighborhoodsOf ?? []);
    result = { ...result, neighborhood: result.neighborhood.filter((v) => valid.has(v)) };
  }
  return result;
}

/**
 * A change to the search. Changing a filter, the sort or the page size sends the person back to
 * page 1 (#46), whatever `page` the change carries; the page is honoured only when it is the one
 * thing that changes, and a change that leaves the search as it was keeps the page. `neighborhoodsOf` is the
 * list of valid neighborhoods of the resulting cities, when the caller has it (BR-005-09).
 */
export function changeSearch(
  search: SearchState,
  change: Partial<SearchState>,
  neighborhoodsOf?: readonly string[],
): SearchState {
  const next = keepDependents(search, { ...search, ...change }, change, neighborhoodsOf);
  // the same search but for the page (a no-op included) keeps the page it asks for; anything else
  // that changed starts over, even when `page` came along with it
  const sameSearch = toApiQuery({ ...next, page: 1 }) === toApiQuery({ ...search, page: 1 });
  return sameSearch ? next : { ...next, page: 1 };
}

/** The filters that can be removed one at a time (the applied-filter chips). */
export type FilterKey =
  | 'state'
  | 'city'
  | 'neighborhood'
  | 'propertyType'
  | 'modality'
  | 'paymentMethods'
  | 'occupancy'
  | 'minPrice'
  | 'maxPrice'
  | 'minDiscount';

/** How many filters are applied: the price range counts once, every other group once. */
export function countApplied(search: SearchState): number {
  const groups = [
    search.state !== null,
    search.city.length > 0,
    search.neighborhood.length > 0,
    search.propertyType.length > 0,
    search.modality.length > 0,
    search.paymentMethods.length > 0,
    search.occupancy !== null,
    search.minPrice !== null || search.maxPrice !== null,
    search.minDiscount !== null,
  ];
  return groups.filter(Boolean).length;
}

/**
 * The search without one filter (a chip's remove button): the whole group, or only `value` of a
 * list. Removing the state or a city follows the dependency rule of `changeSearch` (BR-005-09;
 * `neighborhoodsOf` is the lookup for the cities that remain). The page goes back to 1.
 */
export function withoutFilter(
  search: SearchState,
  key: FilterKey,
  value?: string,
  neighborhoodsOf?: readonly string[],
): SearchState {
  const cleared: Partial<SearchState> = (() => {
    switch (key) {
      case 'state':
        return { state: null };
      case 'city':
      case 'neighborhood':
      case 'propertyType':
      case 'modality':
      case 'paymentMethods':
        return value === undefined
          ? { [key]: [] }
          : { [key]: (search[key] as string[]).filter((v) => v !== value) };
      default:
        return { [key]: null };
    }
  })();
  return changeSearch(search, cleared, neighborhoodsOf);
}
