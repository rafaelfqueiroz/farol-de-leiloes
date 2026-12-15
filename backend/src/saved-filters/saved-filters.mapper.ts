// The saved filter's criteria between code (`FilterData`) and the stored Mixed path
// (`StoredFilterData`). Mongoose casts nothing in a Mixed path, so both directions are explicit:
// the price bounds and the minimum discount cross as Decimal128 (AR-17), and a read tolerates the
// shapes older documents hold (a list stored as one string) without a migration. A read restores
// exactly what was saved (BR-007-10, BR-010-08): any stored text is kept as it is, and only a
// value of the wrong type (an object, a number, an operator-shaped value) is dropped (SC-10). What
// the search would refuse is refused when the saved filter goes through ListAuctionsQueryDto
// again before it becomes a query, never here.
import { fromDecimal128OrNull, toDecimal128 } from '../common/money/decimal128.js';
import type { Types } from 'mongoose';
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
 * that is not a text (an object, a number) is dropped, every text is kept as saved (BR-007-10).
 */
function asList(value: unknown): string[] | undefined {
  const items = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  const kept = items.filter((item): item is string => typeof item === 'string');
  return kept.length > 0 ? kept : undefined;
}

/** A stored text as saved, else absent (SC-10, BR-007-10). */
function asText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Money is read through `fromDecimal128OrNull`: absent stays absent, and a stored value that is
 * not Decimal128 throws, because it means the money migration was not run (AR-17, DV-34).
 */
function money(value: unknown): Decimal | undefined {
  return fromDecimal128OrNull(value as Types.Decimal128 | null | undefined) ?? undefined;
}

/** Each criterion copied by name (AR-36): a key nobody wrote through the API is never passed on. */
export function fromStoredFilterData(storedOrNone: StoredFilterData | undefined): FilterData {
  // A filter saved with no criteria may be stored without its `filters` path.
  const stored = storedOrNone ?? {};
  const candidate: FilterData = {
    state: asText(stored.state),
    city: asList(stored.city),
    neighborhood: asList(stored.neighborhood),
    propertyType: asList(stored.propertyType),
    modality: asList(stored.modality),
    paymentMethods: asList(stored.paymentMethods),
    occupancy: asText(stored.occupancy),
    minPrice: money(stored.minPrice),
    maxPrice: money(stored.maxPrice),
    minDiscount: money(stored.minDiscount),
    sort: asText(stored.sort),
  };
  // Only what is there: a stored null or an absent path both mean "not given".
  return Object.fromEntries(
    Object.entries(candidate).filter(([, value]) => value !== undefined && value !== null),
  ) as FilterData;
}

/** SPEC-008 BR-008-14: the alert switch of a stored saved filter. */
export interface StoredAlertSwitch {
  alertsEnabled?: unknown;
  alertsEnabledAt?: unknown;
}

/**
 * Tolerant read (AR-28 expand): a document written before SPEC-008 has neither path, so alerts are
 * off; only a stored `true` turns them on, and the instant is read only while they are on.
 */
export function fromStoredAlerts(stored: StoredAlertSwitch): {
  alertsEnabled: boolean;
  alertsEnabledAt: Date | null;
} {
  const on = stored.alertsEnabled === true;
  const at = stored.alertsEnabledAt;
  return { alertsEnabled: on, alertsEnabledAt: on && at instanceof Date ? at : null };
}
