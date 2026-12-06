// SPEC-005 + SPEC-007: a saved filter is the search's filters and sort, kept by name. This module is
// the two crossings between a `SearchState` and the `FilterData` the API stores. Pure.
//
// What is stored comes back "as saved" (BR-007-10): a filter saved when the search had other rules,
// or written by another client, may hold values the search refuses today. Applying one runs it
// through the URL's own rules (`parseSearchParams`), so whatever the search would drop from a typed
// URL is dropped here, silently, and the rest still applies.
import type { FilterData } from '@/app/contexts/SavedFiltersContext';
import {
  EMPTY_SEARCH,
  MIN_DISCOUNT_STEPS,
  SORTS,
  parseSearchParams,
  toPageQuery,
  type SearchState,
  type Sort,
} from '@/lib/search-query';

/**
 * The body of "Salvar filtro": every filter that is set and the sort, in the shapes the API takes
 * (lists as lists, money and the discount as strings, AR-17). An unset filter is left out.
 */
export function toFilterData(search: SearchState): FilterData {
  const data: FilterData = { sort: search.sort };
  if (search.state !== null) data.state = search.state;
  if (search.city.length > 0) data.city = [...search.city];
  if (search.neighborhood.length > 0) data.neighborhood = [...search.neighborhood];
  if (search.propertyType.length > 0) data.propertyType = [...search.propertyType];
  if (search.modality.length > 0) data.modality = [...search.modality];
  if (search.paymentMethods.length > 0) data.paymentMethods = [...search.paymentMethods];
  if (search.occupancy !== null) data.occupancy = search.occupancy;
  if (search.minPrice !== null) data.minPrice = search.minPrice;
  if (search.maxPrice !== null) data.maxPrice = search.maxPrice;
  // the API's "40.00": a percentage with two places
  if (search.minDiscount !== null) data.minDiscount = `${search.minDiscount}.00`;
  return data;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** "40.00" or "40" is the step 40; "45.00", "7.5" or anything else is not a step of the filter. */
function discountStep(value: unknown): string | null {
  const raw = text(value);
  const match = raw === null ? null : /^(\d{1,3})(?:\.0{1,2})?$/.exec(raw);
  const step = match?.[1] === undefined ? null : Number(match[1]);
  return step !== null && (MIN_DISCOUNT_STEPS as readonly number[]).includes(step)
    ? String(step)
    : null;
}

/**
 * The search a saved filter asks for, from page 1 and with the page size the person is using. The
 * sort is the filter's, or the current one when it was saved without one (or with one that no
 * longer exists). A city only means something inside its state, and a neighborhood inside its
 * cities (BR-005-09), so a legacy filter that lost the parent loses them too.
 */
export function searchFromFilterData(data: FilterData, current: SearchState): SearchState {
  const params = new URLSearchParams();
  const set = (name: string, value: string | null) => {
    if (value !== null) params.append(name, value);
  };
  set('state', text(data.state));
  for (const name of [
    'city',
    'neighborhood',
    'propertyType',
    'modality',
    'paymentMethods',
  ] as const) {
    for (const value of strings(data[name])) params.append(name, value);
  }
  set('occupancy', text(data.occupancy));
  set('minPrice', text(data.minPrice));
  set('maxPrice', text(data.maxPrice));
  set('minDiscount', discountStep(data.minDiscount));
  const parsed = parseSearchParams(params);
  const savedSort = text(data.sort);
  const sort: Sort =
    savedSort !== null && (SORTS as readonly string[]).includes(savedSort)
      ? (savedSort as Sort)
      : current.sort;
  const city = parsed.state === null ? [] : parsed.city;
  const neighborhood = city.length === 0 ? [] : parsed.neighborhood;
  return {
    ...parsed,
    city,
    neighborhood,
    sort,
    page: 1,
    pageSize: current.pageSize,
  };
}

/**
 * Where "Ver imóveis" goes (the saved-filters page): the search page with what the filter asks for,
 * from page 1, in the order it was saved with (the default one when it has none), through the same
 * rules as `searchFromFilterData`.
 */
export function searchHrefFromFilterData(data: FilterData): string {
  const query = toPageQuery(searchFromFilterData(data, EMPTY_SEARCH));
  return query === '' ? '/search' : `/search?${query}`;
}
