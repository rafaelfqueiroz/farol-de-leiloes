// SPEC-005 BR-005-12..14: the orders a search can take. Pure (AR-05): the enum lives here so the
// DTO, the query builder and the tests share one list without `domain/` importing a framework.

export enum AuctionSort {
  /** BR-005-12 (the default): the current round's date, the nearest first; no date goes last. */
  DATE_ASC = 'date_asc',
  /** BR-005-13: the current minimum price, the lowest first. */
  PRICE_ASC = 'price_asc',
  /** BR-005-13: the current minimum price, the highest first. */
  PRICE_DESC = 'price_desc',
  /** BR-005-14: the discount, the largest first. */
  DISCOUNT_DESC = 'discount_desc',
}

/** A UF as the search takes it (any case): the one pattern of the DTOs, the service and the AI search. */
export const UF_PATTERN = /^[A-Za-z]{2}$/;

/** BR-005-11: the occupancies a search can ask for (`Occupancy` of detail-data.ts). */
export const OCCUPANCY_FILTERS = ['OCCUPIED', 'UNOCCUPIED'] as const;

/** The most values a list filter takes, and the longest city, neighbourhood or property type. */
export const MAX_LIST_VALUES = 30;
export const MAX_TEXT_LENGTH = 100;
