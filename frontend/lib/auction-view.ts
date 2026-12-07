// SPEC-005: what a property's fields MEAN on screen. Pure. The server decides which round is
// running and whether a property is for sale (its clock, at the time of the request); the browser
// never compares dates (BR-005-19 highlights the server's current round, BR-005-23 the server's
// `active`; AR-24 keeps the clock out of the browser). `null` is "not known yet", `[]` is "Caixa
// published none": they are shown differently and never merged (BR-004-15, BR-005-22).
import type { AuctionRecord, AuctionRound, PhaseModality } from '@/lib/auction';
import Decimal from 'decimal.js';
import { formatPercentTruncated } from '@/lib/money';

/** The details page has not been collected yet: payment, expenses and occupancy are unknown. */
export function detailsPending(auction: Pick<AuctionRecord, 'detailsCollectedAt'>): boolean {
  return auction.detailsCollectedAt === null;
}

export type ListState<T> = { kind: 'unknown' } | { kind: 'none' } | { kind: 'value'; value: T };

/** null -> unknown ("em coleta"), [] -> Caixa published none ("Não informado"), else the values. */
function listState<L extends readonly unknown[]>(list: L | null): ListState<L> {
  if (list === null) return { kind: 'unknown' };
  if (list.length === 0) return { kind: 'none' };
  return { kind: 'value', value: list };
}

export function paymentState(
  auction: Pick<AuctionRecord, 'paymentMethods'>,
): ListState<NonNullable<AuctionRecord['paymentMethods']>> {
  return listState(auction.paymentMethods);
}

export function expenseState(
  auction: Pick<AuctionRecord, 'expenseRules'>,
): ListState<NonNullable<AuctionRecord['expenseRules']>> {
  return listState(auction.expenseRules);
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

/**
 * The modalidade: the current phase's, else the last one's; null when the API listed none. The
 * only thing read from `phases`: prices and dates come from the round fields (#197).
 */
export function modalityOf(
  auction: Pick<AuctionRecord, 'currentPhase' | 'phases'>,
): PhaseModality | null {
  return (auction.currentPhase ?? auction.phases.at(-1))?.modality ?? null;
}

/** Whether the property can still be bought (BR-005-23): the server's `active`. */
export function forSale(auction: Pick<AuctionRecord, 'active'>): boolean {
  return auction.active;
}

/**
 * `25,0%` for the API's "25.00"; null when the discount is unknown. One place, cut and not rounded:
 * the backend filters and sorts on the discount rounded to two places, so 39.96 shows 39,9% and
 * never 40,0% under a "40% or more" filter (BR-005-10). Decimal arithmetic (AR-17).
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

/**
 * `59000-000` for the eight digits Caixa may store as `59000000`; a value that is not eight digits
 * is returned as published, trimmed (BR-005-18).
 */
export function formatZipcode(zipcode: string): string {
  const value = zipcode.trim();
  const digits = /^(\d{5})-?(\d{3})$/.exec(value);
  return digits ? `${digits[1]}-${digits[2]}` : value;
}

/**
 * The address line of the property page (BR-005-18): the street and the zip code, which the heading
 * (type, neighbourhood, city/UF) does not carry. A part that is missing is null and the caller says
 * what is true of it: a missing street is "Logradouro não informado" (Caixa published none, BR-005-20),
 * a missing zip code is "CEP ainda não disponível" (the importer does not collect it yet, BR-005-22).
 * Each part stands alone, so there is no "unknown" whole. Plain text: the caller renders it as a React
 * text node (SC-17).
 */
export function addressLineOf(auction: Pick<AuctionRecord, 'address'>): {
  street: string | null;
  zipcode: string | null;
} {
  const street = auction.address?.street?.trim() || null;
  const zipcode = auction.address?.zipcode?.trim() ? formatZipcode(auction.address.zipcode) : null;
  return { street, zipcode };
}

/**
 * The heading and the place line of a result card (SPEC-005 frame): "Casa em Ponta Negra" over
 * "Natal/RN". Without a property type or a neighbourhood the heading is `propertyTitle`, which
 * already names the place, so the place line is left out when it would repeat it. Never invents a
 * type or a neighbourhood.
 */
export function cardHeading(
  auction: Pick<AuctionRecord, 'code' | 'title' | 'propertyType' | 'address'>,
): { title: string; place: string | null } {
  const place = [auction.address?.city, auction.address?.state].filter(Boolean).join('/');
  const neighbourhood = auction.address?.neighborhood;
  if (auction.propertyType && neighbourhood) {
    return { title: `${auction.propertyType} em ${neighbourhood}`, place: place || null };
  }
  const title = propertyTitle(auction);
  return { title, place: auction.propertyType && place ? null : place || null };
}

/**
 * The normalised address when `url` is http(s) with no user name or password, else null: never
 * `javascript:` and never a `user@host` address that reads as another host (SC-17: no unsanitised
 * input in an `href`; SC-24: what Caixa published is untrusted). For an address in our own bucket.
 */
export function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/** Same rules as {@link safeHttpUrl}, but `https:` only: a plain `http:` address is null (SC-17). */
export function safeHttpsUrl(url: string | null | undefined): string | null {
  const safe = safeHttpUrl(url);
  return safe !== null && safe.startsWith('https:') ? safe : null;
}

/** Caixa's own site, the same origin the backend follows (`backend/src/common/caixa-site.ts`, SC-24). */
export const CAIXA_ORIGIN = 'https://venda-imoveis.caixa.gov.br';

/**
 * The normalised address when `url` is on Caixa's own origin (https, host and port) with no user
 * name or password, else null. The link to Caixa's listing goes only there (SC-24).
 */
export function caixaListingUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== CAIXA_ORIGIN) return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * A discount worth a badge: the value as `formatDiscount` shows it (cut to one place) is above
 * zero, so the badge never reads "0,0% de desconto" (BR-005-10). Unknown, zero and negative (above
 * the appraisal) show none. Decimal arithmetic (AR-17).
 */
export function hasDiscount(auction: Pick<AuctionRecord, 'discountPercent'>): boolean {
  return (
    auction.discountPercent !== null &&
    new Decimal(auction.discountPercent).toDecimalPlaces(1, Decimal.ROUND_DOWN).gt(0)
  );
}

/**
 * SPEC-007 BR-007-13: the dates of a property a reminder can be for: the rounds with a date that
 * had not passed when the server answered (`past`, its clock, so server and browser render the
 * same). An open-ended round has no date, and unknown rounds (null) have none to offer.
 */
export function reminderDates(
  auction: Pick<AuctionRecord, 'rounds'>,
): { label: string; date: string }[] {
  return (auction.rounds ?? []).flatMap((round) =>
    round.date !== null && !round.past ? [{ label: round.label, date: round.date }] : [],
  );
}
