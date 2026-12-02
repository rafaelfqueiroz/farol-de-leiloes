// The saved filter's criteria between code (`FilterData`) and the stored Mixed path
// (`StoredFilterData`). Mongoose casts nothing in a Mixed path, so both directions are explicit:
// the price bounds and the minimum discount cross as Decimal128 (AR-17), and a read tolerates the
// shapes older documents hold (a list stored as one string) without a migration (BR-007-10: a
// saved filter always reapplies exactly what was saved).
import type { Types } from 'mongoose';
import type { PaymentMethod } from '../auctions/domain/detail-data.js';
import type { AuctionSort, OCCUPANCY_FILTERS } from '../auctions/domain/search.js';
import { fromDecimal128OrNull, toDecimal128 } from '../common/money/decimal128.js';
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

/** A stored list; an older document may hold a single text where a list belongs. */
function asList(value: string[] | string | undefined): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  return Array.isArray(value) ? value : [value];
}

function money(value: Types.Decimal128 | null | undefined): Decimal | undefined {
  return fromDecimal128OrNull(value) ?? undefined;
}

/** Each criterion copied by name (AR-36): a key nobody wrote through the API is never passed on. */
export function fromStoredFilterData(storedOrNone: StoredFilterData | undefined): FilterData {
  // A filter saved with no criteria may be stored without its `filters` path.
  const stored = storedOrNone ?? {};
  const candidate: FilterData = {
    state: stored.state,
    city: asList(stored.city),
    neighborhood: asList(stored.neighborhood),
    propertyType: asList(stored.propertyType),
    modality: asList(stored.modality),
    paymentMethods: asList(stored.paymentMethods) as PaymentMethod[] | undefined,
    occupancy: stored.occupancy as (typeof OCCUPANCY_FILTERS)[number] | undefined,
    minPrice: money(stored.minPrice),
    maxPrice: money(stored.maxPrice),
    minDiscount: money(stored.minDiscount),
    sort: stored.sort as AuctionSort | undefined,
  };
  // Only what is there: a stored null or an absent path both mean "not given".
  return Object.fromEntries(
    Object.entries(candidate).filter(([, value]) => value !== undefined && value !== null),
  ) as FilterData;
}
