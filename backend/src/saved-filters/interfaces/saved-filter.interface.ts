import type { Decimal } from '../../common/money/money.js';
import type { PaymentMethod } from '../../auctions/domain/detail-data.js';
import type { AuctionSort, OCCUPANCY_FILTERS } from '../../auctions/domain/search.js';

/**
 * A saved filter's criteria in code: the filter set of GET /api/auctions (SPEC-005) and its sort,
 * the list filters always as lists, the price bounds reais and the discount a percentage, both as
 * Decimal (AR-17). A filter saved before SPEC-005's fields holds only state to maxPrice. A read
 * returns every stored text as saved (BR-007-10, BR-010-08), so a value may lie outside the
 * search's sets: a saved filter is revalidated through ListAuctionsQueryDto before it becomes a
 * query, never spread into one.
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
  paymentMethods?: PaymentMethod[];
  occupancy?: (typeof OCCUPANCY_FILTERS)[number];
  minPrice?: Decimal;
  maxPrice?: Decimal;
  minDiscount?: Decimal;
  /** The order of the results; absent means the search's default (DATE_ASC). */
  sort?: AuctionSort;
}

export interface SavedFilter {
  _id: string;
  name: string;
  filters: FilterData;
  createdAt: Date;
}
