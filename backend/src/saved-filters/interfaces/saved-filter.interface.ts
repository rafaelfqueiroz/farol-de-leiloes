import type { Decimal } from '../../common/money/money.js';

/**
 * A saved filter's criteria in code: the filter set of GET /api/auctions (SPEC-005) and its sort,
 * the list filters always as lists, the price bounds reais and the discount a percentage, both as
 * Decimal (AR-17). A filter saved before SPEC-005's fields holds only state to maxPrice. A read
 * returns every stored text as saved (BR-007-10, BR-010-08), so a value may lie outside the
 * search's sets, which is why the sets are plain text here: a saved filter becomes a query only
 * through `toSearchQuery` (saved-filter-query.ts), which revalidates it through
 * ListAuctionsQueryDto (AR-33, SC-10), never by spreading it into one.
 */
export interface FilterData {
  state?: string;
  city?: string[];
  neighborhood?: string[];
  propertyType?: string[];
  /**
   * What was saved: the search takes PhaseModality values, but a filter saved before the search
   * validated them may hold any text, and BR-007-10 reapplies what was saved, so a read keeps it.
   */
  modality?: string[];
  /** As saved (BR-007-10): the search takes PaymentMethod values. */
  paymentMethods?: string[];
  /** As saved (BR-007-10): the search takes OCCUPANCY_FILTERS values. */
  occupancy?: string;
  minPrice?: Decimal;
  maxPrice?: Decimal;
  minDiscount?: Decimal;
  /** As saved (BR-007-10): the search takes AuctionSort values; absent means its default (DATE_ASC). */
  sort?: string;
}

export interface SavedFilter {
  _id: string;
  name: string;
  filters: FilterData;
  createdAt: Date;
  /** SPEC-008 BR-008-14: false when never turned on (and for a filter saved before SPEC-008). */
  alertsEnabled: boolean;
  /** SPEC-008: when the alerts were last turned on; null while they are off. */
  alertsEnabledAt: Date | null;
}
