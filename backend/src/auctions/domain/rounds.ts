// SPEC-004 BR-004-13, BR-004-14: the sale rounds of a property, its current round and discount.
// Pure (AR-05): "now" is an argument (AR-24), money is a Decimal (AR-17).
import { Decimal } from '../../common/money/money.js';
import type { PhaseDate, RoundPrices } from './detail-data.js';
import { brasiliaInstant } from './import-schedule.js';
import { PhaseModality } from './modality.js';

/**
 * One sale round. `date` is the instant the round ends (Brasília wall clock read by the collector,
 * BR-004-12); null means the round is open-ended (BR-004-13): the collector writes it only for a
 * modality without a published end date. A property whose rounds have not been collected has NO
 * rounds at all (empty), which is unknown, never a default (BR-004-15).
 */
export interface Round {
  label: string;
  /** Reais, as the detail page stated it; null when the page gave none. */
  minimumPrice: Decimal | null;
  date: Date | null;
  /**
   * BR-004-06, DL-004-01: the daily list's price for this round, set when the list's figure CHANGED
   * in a list of this round (`roundOfList`). It is this round's price (never another's) until the
   * list changes it or the rounds are dropped: no page ends it, agreeing or not, so a page that
   * later goes back to an old figure cannot win over a list that did not change. Absent: no change
   * of the list ever priced this round. The page's `minimumPrice` is kept beside it.
   */
  listPrice?: Decimal;
}

/**
 * The dated round that ended last before `round` (an open-ended round comes after every dated one);
 * null when `round` is the first.
 */
export function roundBefore(rounds: readonly Round[], round: Round): Round | null {
  let before: Round | null = null;
  for (const other of rounds) {
    if (other.date === null || endOf(other) >= endOf(round)) continue;
    if (before === null || endOf(other) > endOf(before)) before = other;
  }
  return before;
}

/**
 * BR-004-07: the round a list's price is for: the one current at 00h00 Brasília of the list's
 * generation day (`YYYY-MM-DD`). It is fixed by the list, never by when the list is applied, so a
 * retry of the same list, hours or days later, prices the same round and reads the same old value:
 * a list made on the day a round ends (at 10h00, say) is still that round's.
 */
export function roundOfList(rounds: readonly Round[], generatedOn: string): Round | null {
  return currentRound(rounds, brasiliaInstant(generatedOn, 0));
}

/** A round's price: the list's later figure for it, else the page's. Every reader asks this. */
export function roundPrice(round: Round): Decimal | null {
  return round.listPrice ?? round.minimumPrice;
}

/**
 * BR-004-13: the earliest round whose date has not passed at `now`, or the open-ended round. A
 * round whose date is exactly `now` has passed: the 2nd round of an SFI auction starts at the
 * instant the 1st one ends. Null when there are no rounds (unknown) or all have passed.
 */
export function currentRound(rounds: readonly Round[], now: Date): Round | null {
  let current: Round | null = null;
  for (const round of rounds) {
    if (round.date !== null && round.date.getTime() <= now.getTime()) continue;
    // An open-ended round has no end: it is after every dated one.
    if (current === null || endOf(round) < endOf(current)) current = round;
  }
  return current;
}

/** One round as the property page shows it: where it stands at `now` (BR-005-18). */
export interface RoundStanding {
  round: Round;
  /** The round running at `now` (`currentRound`); at most one. */
  current: boolean;
  /** Its date has passed at `now`; an open-ended round never has. */
  past: boolean;
}

/**
 * BR-005-18: every round with whether it is the current one and whether it is over, at `now`
 * (BR-004-13: a round whose date is exactly `now` has passed). Stored order is kept. A caller that
 * already holds the current round passes it, which must be an element of `rounds` (the match is by
 * identity).
 */
export function roundStandings(
  rounds: readonly Round[],
  now: Date,
  current: Round | null = currentRound(rounds, now),
): RoundStanding[] {
  return rounds.map((round) => ({
    round,
    current: round === current,
    past: round.date !== null && round.date.getTime() <= now.getTime(),
  }));
}

function endOf(round: Round): number {
  return round.date === null ? Number.POSITIVE_INFINITY : round.date.getTime();
}

/** The price shown while `current` is the current round (null: none is). */
export function priceWhileCurrent(
  current: Round | null,
  listPrice: Decimal | null,
): Decimal | null {
  return (current === null ? null : roundPrice(current)) ?? listPrice;
}

/**
 * BR-004-13: the current round's minimum price (`roundPrice`). When the round has none, or no
 * round was collected yet, the list's own price (`listPrice`, the daily list's "Preço") stands: it
 * is the price Caixa published for the round running when the list was made.
 */
export function currentMinimumPrice(
  rounds: readonly Round[],
  listPrice: Decimal | null,
  now: Date,
): Decimal | null {
  return priceWhileCurrent(currentRound(rounds, now), listPrice);
}

/**
 * BR-004-14 / DL-004-07: (appraisal - minimum price) / appraisal, as a percentage, computed by
 * the platform. Zero or negative when the price reaches or passes the appraisal, and stored and
 * shown as computed, never clamped. Full precision (AR-19: rounding happens at display). Null when
 * either figure is unknown or the appraisal is zero.
 *
 *   discountPercent(200000, 150000) -> 25;  discountPercent(100000, 120000) -> -20
 */
export function discountPercent(
  appraisalPrice: Decimal | null,
  minimumPrice: Decimal | null,
): Decimal | null {
  if (appraisalPrice === null || minimumPrice === null || appraisalPrice.isZero()) return null;
  return appraisalPrice.minus(minimumPrice).div(appraisalPrice).times(100);
}

const NO_PRICES: RoundPrices = { first: null, second: null, single: null };

const SFI_LABELS = { 1: '1º Leilão', 2: '2º Leilão' } as const;

/** The price a page states for an SFI auction: the 1st's can be written as the single price. */
function sfiPrice(ordinal: 1 | 2, prices: RoundPrices): Decimal | null {
  return ordinal === 1 ? (prices.first ?? prices.single) : prices.second;
}

/**
 * The rounds a detail page's dates and prices make, by modality (BR-004-13). An SFI auction has a
 * 1st and a 2nd round, each made from the date the page NUMBERS so, with the price the page states
 * for that number: a page with only the 2nd date makes only the 2nd round, and a date without a
 * number makes none (which auction it is would be a guess, BR-004-15). Open bidding and online sale
 * have one dated round each, with the page's single price; a direct online sale has no end date,
 * so one open-ended round. A round without a date is made ONLY there: no date for a modality that
 * needs one is unknown, never open-ended.
 *
 *   roundsFromPhaseDates(SFI_AUCTION, [{ ordinal: 2, date: d2 }], { first: 150, second: 120, single: null })
 *     -> [{ '2º Leilão', 120, d2 }]
 */
export function roundsFromPhaseDates(
  modality: PhaseModality,
  dates: readonly PhaseDate[],
  prices: RoundPrices = NO_PRICES,
): Round[] {
  const single = (label: string): Round[] =>
    dates.slice(0, 1).map(({ date }) => ({
      label,
      minimumPrice: prices.single ?? prices.first,
      date,
    }));
  switch (modality) {
    case PhaseModality.SFI_AUCTION:
      return dates.flatMap(({ ordinal, date }) =>
        ordinal === null
          ? []
          : [{ label: SFI_LABELS[ordinal], minimumPrice: sfiPrice(ordinal, prices), date }],
      );
    case PhaseModality.OPEN_BIDDING:
      return single('Licitação');
    case PhaseModality.ONLINE_SALES:
      return single('Venda Online');
    case PhaseModality.DIRECT_ONLINE_SALES:
      return [{ label: 'Venda Direta', minimumPrice: prices.single ?? prices.first, date: null }];
  }
}

/**
 * BR-004-15: unknown never replaces known. `next` is what a page made, `stored` what the property
 * holds:
 *  - a round whose price the page does not state keeps the stored price of the same label;
 *  - an SFI auction the page does not DATE (it lists only the other one) keeps its stored date,
 *    with the page's price for it when it states one. Not when the stored label cannot be trusted:
 *    a LONE round with no price is what migration 0012 made of one legacy date, labelled "1º" for
 *    want of a number, and a stored date out of order (the 1st not before the 2nd) is the same
 *    guess or stale. Those are dropped, and the page's numbered date stands;
 *  - a round keeps the list's price (`listPrice`) whatever the page now states (DL-004-01: only
 *    the list changes it). A round that takes the place of a dropped one with the SAME date (a
 *    guessed label corrected) is the same auction and takes its `listPrice`.
 * A page that dates nothing makes no rounds: the caller keeps the stored ones as they are.
 */
export function keepKnownRounds(
  next: readonly Round[],
  stored: readonly Round[],
  prices: RoundPrices = NO_PRICES,
): Round[] {
  const storedAs = (label: string) => stored.find((candidate) => candidate.label === label);
  // A stored round of the same date under a label the page does not use: the same auction.
  const relabelled = (round: Round) =>
    stored.find(
      (candidate) =>
        candidate.date !== null &&
        candidate.date.getTime() === round.date?.getTime() &&
        !next.some((other) => other.label === candidate.label),
    );
  const merged = next.map((round) => {
    const before = storedAs(round.label);
    const minimumPrice = round.minimumPrice ?? before?.minimumPrice ?? null;
    const listPrice = before?.listPrice ?? relabelled(round)?.listPrice;
    return listPrice === undefined
      ? { ...round, minimumPrice }
      : { ...round, minimumPrice, listPrice };
  });
  const undated = (ordinal: 1 | 2): Round | null => {
    if (merged.some((round) => round.label === SFI_LABELS[ordinal])) return null;
    const known = storedAs(SFI_LABELS[ordinal]);
    const other = merged.find((round) => round.label === SFI_LABELS[ordinal === 1 ? 2 : 1]);
    if (known?.date == null || other?.date == null) return null;
    if (stored.length === 1 && known.minimumPrice === null) return null;
    const inOrder = ordinal === 1 ? known.date < other.date : known.date > other.date;
    return inOrder
      ? { ...known, minimumPrice: sfiPrice(ordinal, prices) ?? known.minimumPrice }
      : null;
  };
  const first = undated(1);
  const second = undated(2);
  return [...(first ? [first] : []), ...merged, ...(second ? [second] : [])];
}
