// The saved filter's criteria between code (`FilterData`) and the stored Mixed path
// (`StoredFilterData`). Mongoose casts nothing in a Mixed path, so both directions are explicit:
// the price bounds and the minimum discount cross as Decimal128 (AR-17), and a read tolerates the
// shapes older documents hold (a list stored as one string) without a migration (BR-007-10: a
// saved filter always reapplies exactly what was saved). A stored value of the wrong type or
// outside its set is dropped silently (SC-10); `modality` keeps any text, as saved.
import { PaymentMethod } from '../auctions/domain/detail-data.js';
import { AuctionSort, OCCUPANCY_FILTERS, UF_PATTERN } from '../auctions/domain/search.js';
import { fromDecimal128, isDecimal128, toDecimal128 } from '../common/money/decimal128.js';
import type { Decimal } from '../common/money/money.js';
import type { FilterData } from './interfaces/saved-filter.interface.js';
import type { StoredFilterData } from './schemas/saved-filter.schema.js';

/** AR-17: the price bounds and the minimum discount are written as Decimal128. */
export function toStoredFilterData(filters: FilterData): StoredFilterData {
  const { minPrice, maxPrice, minDiscount, ...criteria } = filters;
  const stored: StoredFilterData = { ...criteria };
  if (minPrice !== undefined) stored.minPrice = toDecimal128(minPrice);
  if (maxPrice !== undefined) stored.maxPrice = toDecimal128(maxPrice);
  if (minDiscount !== undefined) stored.minDiscount = toDecimal128(minDiscount);
  return stored;
}

/**
 * A stored list (SC-10): an older document may hold a single text where a list belongs; anything
 * that is not a text (an object, a number) is dropped, and so is an item `keep` refuses.
 */
function asList(
  value: unknown,
  keep: (item: string) => boolean = () => true,
): string[] | undefined {
  const items = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  const kept = items.filter((item): item is string => typeof item === 'string' && keep(item));
  return kept.length > 0 ? kept : undefined;
}

function inList<T extends string>(values: readonly T[]): (item: string) => item is T {
  return (item): item is T => (values as readonly string[]).includes(item);
}

/** A value of the expected set, else absent (SC-10). */
function oneOf<T extends string>(values: readonly T[], value: unknown): T | undefined {
  return typeof value === 'string' && inList(values)(value) ? value : undefined;
}

/** Only a real Decimal128 is money; a number, a text or an object is dropped, not guessed (SC-10). */
function money(value: unknown): Decimal | undefined {
  return isDecimal128(value) ? fromDecimal128(value) : undefined;
}

/** Each criterion copied by name (AR-36): a key nobody wrote through the API is never passed on. */
export function fromStoredFilterData(storedOrNone: StoredFilterData | undefined): FilterData {
  // A filter saved with no criteria may be stored without its `filters` path.
  const stored = storedOrNone ?? {};
  const candidate: FilterData = {
    state:
      typeof stored.state === 'string' && UF_PATTERN.test(stored.state) ? stored.state : undefined,
    city: asList(stored.city),
    neighborhood: asList(stored.neighborhood),
    propertyType: asList(stored.propertyType),
    modality: asList(stored.modality),
    paymentMethods: asList(stored.paymentMethods, inList(Object.values(PaymentMethod))) as
      PaymentMethod[] | undefined,
    occupancy: oneOf(OCCUPANCY_FILTERS, stored.occupancy),
    minPrice: money(stored.minPrice),
    maxPrice: money(stored.maxPrice),
    minDiscount: money(stored.minDiscount),
    sort: oneOf(Object.values(AuctionSort), stored.sort),
  };
  // Only what is there: a stored null or an absent path both mean "not given".
  return Object.fromEntries(
    Object.entries(candidate).filter(([, value]) => value !== undefined && value !== null),
  ) as FilterData;
}
