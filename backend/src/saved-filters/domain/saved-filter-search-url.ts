// SPEC-008 part L (boards E4 and E4c, choice 16): where the digest's "Ver todos" of a filter leads,
// the search page with what the filter asks for. It is the rule of the site's "Ver imóveis"
// (`searchHrefFromFilterData`, frontend/app/components/search/saved-filter-search.ts, over
// `parseSearchParams` and `toPageQuery` of frontend/lib/search-query.ts), with one table of cases
// read by both (test/fixtures/saved-filter-search-urls.json). A stored value the search page refuses
// is left out. Two such cases open a WIDER search than the filter (accepted on board E4c): a discount
// that is not 10, 20, up to 90, and a city with no state (or a neighbourhood with no city).
// Pure (AR-05): no framework, no I/O.
import { PaymentMethod } from '../../auctions/domain/detail-data.js';
import { PhaseModality } from '../../auctions/domain/modality.js';
import {
  AuctionSort,
  MAX_LIST_VALUES,
  MAX_TEXT_LENGTH,
  OCCUPANCY_FILTERS,
  UF_PATTERN,
} from '../../auctions/domain/search.js';
import { isMoneyString, parseMoney } from '../../common/money/money.js';

/** A saved filter's criteria in the shapes the API answers: money and the discount as text (AR-17). */
export interface SearchedFilter {
  readonly state?: string;
  readonly city?: readonly string[];
  readonly neighborhood?: readonly string[];
  readonly propertyType?: readonly string[];
  readonly modality?: readonly string[];
  readonly paymentMethods?: readonly string[];
  readonly occupancy?: string;
  readonly minPrice?: string;
  readonly maxPrice?: string;
  readonly minDiscount?: string;
  readonly sort?: string;
}

/** The discounts the search page offers: 10 % to 90 %, in steps of 10. */
const DISCOUNT_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : [];

/** Trimmed, once each; an empty, too long or comma-holding text is dropped. */
function textList(value: unknown): string[] {
  const kept = strings(value)
    .map((each) => each.trim())
    .filter((each) => each !== '' && each.length <= MAX_TEXT_LENGTH && !each.includes(','));
  return [...new Set(kept)].slice(0, MAX_LIST_VALUES);
}

/** The known values picked, in the enum's own order. */
function enumList(value: unknown, allowed: readonly string[]): string[] {
  const picked = new Set(strings(value));
  return allowed.filter((each) => picked.has(each));
}

const enumOne = (value: unknown, allowed: readonly string[]): string | null => {
  const found = text(value);
  return found !== null && allowed.includes(found) ? found : null;
};

const money = (value: unknown): string | null => (isMoneyString(value) ? value : null);

/** "40.00" or "40" is the step 40; anything else is no step of the filter. */
function discount(value: unknown): string | null {
  const match = /^(\d{1,3})(?:\.0{1,2})?$/.exec(text(value) ?? '');
  const step = match ? Number(match[1]) : null;
  return step !== null && DISCOUNT_STEPS.includes(step) ? String(step) : null;
}

/** The path and query of the search page for `filter`: `/search` when nothing is set. */
export function savedFilterSearchPath(filter: SearchedFilter): string {
  const state = UF_PATTERN.test(text(filter.state) ?? '')
    ? String(filter.state).toUpperCase()
    : null;
  // A city only means something inside its state, a neighbourhood inside its cities (BR-005-09).
  const city = state === null ? [] : textList(filter.city);
  const neighbourhood = city.length === 0 ? [] : textList(filter.neighborhood);
  let [minPrice, maxPrice] = [money(filter.minPrice), money(filter.maxPrice)];
  // A minimum above the maximum is refused by the search: both are dropped.
  if (minPrice !== null && maxPrice !== null && parseMoney(minPrice).gt(parseMoney(maxPrice))) {
    [minPrice, maxPrice] = [null, null];
  }
  const sort = enumOne(filter.sort, Object.values(AuctionSort));

  const query = new URLSearchParams();
  const add = (name: string, ...values: (string | null)[]) => {
    for (const value of values) if (value !== null) query.append(name, value);
  };
  add('state', state);
  add('city', ...city);
  add('neighborhood', ...neighbourhood);
  add('propertyType', ...textList(filter.propertyType));
  add('modality', ...enumList(filter.modality, Object.values(PhaseModality)));
  add('paymentMethods', ...enumList(filter.paymentMethods, Object.values(PaymentMethod)));
  add('occupancy', enumOne(filter.occupancy, OCCUPANCY_FILTERS));
  add('minPrice', minPrice);
  add('maxPrice', maxPrice);
  add('minDiscount', discount(filter.minDiscount));
  // The default order is not written.
  add('sort', sort === AuctionSort.DATE_ASC ? null : sort);
  const written = query.toString();
  return written === '' ? '/search' : `/search?${written}`;
}
