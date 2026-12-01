// SPEC-005: what a property's fields MEAN on screen. Pure. The server decides which round is
// running and whether a property is for sale (its clock, at the time of the request); the browser
// never compares dates (BR-005-18). `null` is "not known yet", `[]` is "Caixa published none":
// they are shown differently and never merged (BR-004-15, BR-005-22).
import type { AuctionRecord, AuctionRound } from '@/lib/auction';
import { formatPercentTruncated } from '@/lib/money';

/** The details page has not been collected yet: payment, expenses and occupancy are unknown. */
export function detailsPending(auction: Pick<AuctionRecord, 'detailsCollectedAt'>): boolean {
  return auction.detailsCollectedAt === null;
}

export type ListState<T> = { kind: 'unknown' } | { kind: 'none' } | { kind: 'value'; value: T };

/** null -> unknown ("em coleta"), [] -> Caixa published none ("Não informado"), else the values. */
function listState<T>(list: readonly T[] | null): ListState<readonly T[]> {
  if (list === null) return { kind: 'unknown' };
  if (list.length === 0) return { kind: 'none' };
  return { kind: 'value', value: list };
}

export function paymentState(
  auction: Pick<AuctionRecord, 'paymentMethods'>,
): ListState<NonNullable<AuctionRecord['paymentMethods']>> {
  return listState(auction.paymentMethods) as ListState<
    NonNullable<AuctionRecord['paymentMethods']>
  >;
}

export function expenseState(
  auction: Pick<AuctionRecord, 'expenseRules'>,
): ListState<NonNullable<AuctionRecord['expenseRules']>> {
  return listState(auction.expenseRules) as ListState<NonNullable<AuctionRecord['expenseRules']>>;
}

/** null -> unknown; never read as "unoccupied". */
export function occupancyState(
  auction: Pick<AuctionRecord, 'occupancy'>,
): { kind: 'unknown' } | { kind: 'value'; value: NonNullable<AuctionRecord['occupancy']> } {
  return auction.occupancy === null
    ? { kind: 'unknown' }
    : { kind: 'value', value: auction.occupancy };
}

export type RoundStatus = 'current' | 'past' | 'upcoming';

/** By the server's flags: a round neither running nor over is still to come. */
export function roundStatus(round: Pick<AuctionRound, 'current' | 'past'>): RoundStatus {
  if (round.current) return 'current';
  return round.past ? 'past' : 'upcoming';
}

/** Whether the property can still be bought (BR-005-17): the server's `active`. */
export function forSale(auction: Pick<AuctionRecord, 'active'>): boolean {
  return auction.active;
}

/**
 * `25,0%` for the API's "25.00"; null when the discount is unknown. One place, cut and not rounded:
 * the backend filters and sorts on the discount rounded to two places, so 39.96 shows 39,9% and
 * never 40,0% under a "40% or more" filter (BR-005-09). Decimal arithmetic (AR-17).
 */
export function formatDiscount(auction: Pick<AuctionRecord, 'discountPercent'>): string | null {
  return auction.discountPercent === null ? null : formatPercentTruncated(auction.discountPercent);
}

/** "Casa em Natal/RN"; falls back to the Caixa title, then to the code. Never invents a type. */
export function propertyTitle(
  auction: Pick<AuctionRecord, 'code' | 'title' | 'propertyType' | 'address'>,
): string {
  const place = [auction.address?.city, auction.address?.state].filter(Boolean).join('/');
  if (auction.propertyType && place) return `${auction.propertyType} em ${place}`;
  if (auction.title) return auction.title;
  return place ? `Imóvel em ${place}` : `Imóvel ${auction.code}`;
}
