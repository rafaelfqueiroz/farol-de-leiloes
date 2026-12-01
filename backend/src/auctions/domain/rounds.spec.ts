// SPEC-004 BR-004-13, BR-004-14: the current round and the discount, every expectation worked out
// by hand. The acceptance case of an SFI auction across the zone matrix is sfi-rounds.spec.ts.
import { describe, expect, it } from 'vitest';
import { Decimal } from '../../common/money/money.js';
import { PhaseModality } from './modality.js';
import {
  currentMinimumPrice,
  currentRound,
  discountPercent,
  type Round,
  keepKnownRounds,
  roundBefore,
  roundOfList,
  roundPrice,
  roundStandings,
  roundsFromPhaseDates,
} from './rounds.js';

const d = (value: string) => new Decimal(value);
const round = (label: string, date: string | null, price: string | null = null): Round => ({
  label,
  date: date === null ? null : new Date(date),
  minimumPrice: price === null ? null : d(price),
});
const NOW = new Date('2026-03-10T13:00:00.000Z');

describe('currentRound (BR-004-13)', () => {
  it('is null with no rounds (not collected yet) and when every date has passed', () => {
    expect(currentRound([], NOW)).toBeNull();
    expect(currentRound([round('1º Leilão', '2026-03-10T13:00:00Z')], NOW)).toBeNull();
  });

  it('is the earliest round whose date has not passed, whatever the order stored', () => {
    const first = round('1º Leilão', '2026-03-10T13:00:01Z');
    const second = round('2º Leilão', '2026-03-16T13:00:00Z');
    expect(currentRound([second, first], NOW)).toBe(first);
    expect(currentRound([first, second], NOW)).toBe(first);
  });

  it('moves to the next round at the instant the previous date is reached', () => {
    const first = round('1º Leilão', '2026-03-10T13:00:00Z');
    const second = round('2º Leilão', '2026-03-16T13:00:00Z');
    expect(currentRound([first, second], new Date('2026-03-10T12:59:59.999Z'))).toBe(first);
    expect(currentRound([first, second], NOW)).toBe(second);
  });

  it('has an open-ended round (no date) as the last one', () => {
    const open = round('Venda Direta', null);
    const dated = round('Licitação', '2026-03-11T13:00:00Z');
    expect(currentRound([open], NOW)).toBe(open);
    expect(currentRound([open, dated], NOW)).toBe(dated);
    expect(currentRound([dated, open], NOW)).toBe(dated);
    expect(currentRound([open, round('old', '2020-01-01T00:00:00Z')], NOW)).toBe(open);
  });
});

describe('currentMinimumPrice (BR-004-13)', () => {
  const rounds = [
    round('1º Leilão', '2026-03-10T13:00:00Z', '150000.00'),
    round('2º Leilão', '2026-03-16T13:00:00Z', '120000.00'),
  ];

  it('is the current round price, switching with the clock and no import', () => {
    expect(currentMinimumPrice(rounds, d('150000'), new Date('2026-03-10T12:59:00Z'))).toEqual(
      d('150000'),
    );
    expect(currentMinimumPrice(rounds, d('150000'), NOW)).toEqual(d('120000'));
  });

  it('falls back to the list price when the round gave none or no round is known', () => {
    expect(currentMinimumPrice([round('x', '2026-03-11T00:00:00Z')], d('99.5'), NOW)).toEqual(
      d('99.5'),
    );
    expect(currentMinimumPrice([], d('99.5'), NOW)).toEqual(d('99.5'));
    expect(currentMinimumPrice([], null, NOW)).toBeNull();
  });
});

describe('discountPercent (BR-004-14)', () => {
  it('is (appraisal - price) / appraisal as a percentage', () => {
    expect(discountPercent(d('200000'), d('150000'))).toEqual(d('25'));
    expect(discountPercent(d('250000'), d('91589.89'))).toEqual(d('63.364044'));
  });

  it('is zero at the appraisal and keeps a negative value above it, never clamped', () => {
    expect(discountPercent(d('100000'), d('100000'))).toEqual(d('0'));
    expect(discountPercent(d('100000'), d('120000'))).toEqual(d('-20'));
  });

  it('is unknown when a figure is missing or the appraisal is zero', () => {
    expect(discountPercent(null, d('1'))).toBeNull();
    expect(discountPercent(d('1'), null)).toBeNull();
    expect(discountPercent(d('0'), d('1'))).toBeNull();
  });
});

const first = new Date('2026-03-10T13:00:00Z');
const second = new Date('2026-03-16T13:00:00Z');
const numbered = (ordinal: 1 | 2, date: Date) => ({ ordinal, date });
const unnumbered = (date: Date) => ({ ordinal: null, date });
const bothDates = [numbered(1, first), numbered(2, second)];

describe('roundsFromPhaseDates', () => {
  it('makes a 1st and 2nd round of an SFI auction, and none when no date was found', () => {
    expect(roundsFromPhaseDates(PhaseModality.SFI_AUCTION, bothDates)).toEqual([
      { label: '1º Leilão', minimumPrice: null, date: first },
      { label: '2º Leilão', minimumPrice: null, date: second },
    ]);
    expect(roundsFromPhaseDates(PhaseModality.SFI_AUCTION, [])).toEqual([]);
  });

  it('labels and prices a round by the number of its date, never by its position', () => {
    const prices = { first: d('150000'), second: d('120500.50'), single: null };

    expect(roundsFromPhaseDates(PhaseModality.SFI_AUCTION, [numbered(2, second)], prices)).toEqual([
      { label: '2º Leilão', minimumPrice: d('120500.50'), date: second },
    ]);
    // The 1st auction's price alone never makes a round: without its date it is not open-ended.
    expect(roundsFromPhaseDates(PhaseModality.SFI_AUCTION, [numbered(1, first)], prices)).toEqual([
      { label: '1º Leilão', minimumPrice: d('150000'), date: first },
    ]);
    // A date the page does not number says nothing about which auction it is (BR-004-15).
    expect(roundsFromPhaseDates(PhaseModality.SFI_AUCTION, [unnumbered(second)], prices)).toEqual(
      [],
    );
  });

  it('makes one dated round of open bidding and of an online sale, none without a date', () => {
    expect(
      roundsFromPhaseDates(PhaseModality.OPEN_BIDDING, [unnumbered(first), unnumbered(second)]),
    ).toEqual([{ label: 'Licitação', minimumPrice: null, date: first }]);
    expect(roundsFromPhaseDates(PhaseModality.ONLINE_SALES, [unnumbered(first)])).toEqual([
      { label: 'Venda Online', minimumPrice: null, date: first },
    ]);
    expect(roundsFromPhaseDates(PhaseModality.OPEN_BIDDING, [])).toEqual([]);
    expect(roundsFromPhaseDates(PhaseModality.ONLINE_SALES, [])).toEqual([]);
  });

  it('makes one open-ended round of a direct online sale: it has no end date', () => {
    expect(roundsFromPhaseDates(PhaseModality.DIRECT_ONLINE_SALES, [])).toEqual([
      { label: 'Venda Direta', minimumPrice: null, date: null },
    ]);
  });
});

describe('roundsFromPhaseDates with the prices a page states (BR-004-11, BR-004-13)', () => {
  const prices = { first: d('192622.00'), second: d('170201.84'), single: null };

  it('gives each SFI round its own price', () => {
    expect(roundsFromPhaseDates(PhaseModality.SFI_AUCTION, bothDates, prices)).toEqual([
      { label: '1º Leilão', minimumPrice: d('192622.00'), date: first },
      { label: '2º Leilão', minimumPrice: d('170201.84'), date: second },
    ]);
  });

  it('takes the 1st round price from the single price when the page has no 1st-round price', () => {
    const singleOnly = { first: null, second: null, single: d('100.00') };

    expect(roundsFromPhaseDates(PhaseModality.SFI_AUCTION, bothDates, singleOnly)).toEqual([
      { label: '1º Leilão', minimumPrice: d('100.00'), date: first },
      { label: '2º Leilão', minimumPrice: null, date: second },
    ]);
  });

  it('gives the single price to the one round of the other modalities, the 1st as a fallback', () => {
    const single = { first: null, second: null, single: d('89575.84') };
    const firstOnly = { first: d('50.00'), second: null, single: null };
    const dated = [unnumbered(first)];

    expect(
      roundsFromPhaseDates(PhaseModality.OPEN_BIDDING, dated, single)[0]?.minimumPrice,
    ).toEqual(d('89575.84'));
    expect(
      roundsFromPhaseDates(PhaseModality.ONLINE_SALES, dated, firstOnly)[0]?.minimumPrice,
    ).toEqual(d('50.00'));
    expect(roundsFromPhaseDates(PhaseModality.DIRECT_ONLINE_SALES, [], single)).toEqual([
      { label: 'Venda Direta', minimumPrice: d('89575.84'), date: null },
    ]);
    expect(
      roundsFromPhaseDates(PhaseModality.DIRECT_ONLINE_SALES, [], firstOnly)[0]?.minimumPrice,
    ).toEqual(d('50.00'));
  });
});

describe('keepKnownRounds (BR-004-15)', () => {
  const stored = [
    round('1º Leilão', '2026-03-10T13:00:00Z', '100'),
    round('2º Leilão', '2026-03-16T13:00:00Z', '80'),
  ];

  it('keeps the stored price of a round the page gives dates for but no price', () => {
    const merged = keepKnownRounds(
      [round('1º Leilão', '2026-03-11T13:00:00Z'), round('2º Leilão', '2026-03-16T13:00:00Z')],
      stored,
    );

    expect(merged.map((r) => r.minimumPrice?.toString() ?? null)).toEqual(['100', '80']);
    expect(merged.map((r) => r.date?.toISOString())).toEqual([
      '2026-03-11T13:00:00.000Z',
      '2026-03-16T13:00:00.000Z',
    ]);
  });

  it('takes the page price when it states one, even a different one', () => {
    const merged = keepKnownRounds([round('1º Leilão', '2026-03-10T13:00:00Z', '90')], stored);

    expect(merged[0]?.minimumPrice?.toString()).toBe('90');
  });

  it('leaves unknown what was never known, and a round that was not stored', () => {
    const merged = keepKnownRounds(
      [round('1º Leilão', '2026-03-10T13:00:00Z'), round('Licitação', '2026-03-10T13:00:00Z')],
      [round('1º Leilão', '2026-03-10T13:00:00Z')],
    );

    expect(merged.map((r) => r.minimumPrice)).toEqual([null, null]);
  });
});

describe('keepKnownRounds: an SFI auction the page does not date (BR-004-15)', () => {
  const one = round('1º Leilão', '2026-03-10T13:00:00Z', '100');
  const two = round('2º Leilão', '2026-03-16T13:00:00Z', '80');
  const none = { first: null, second: null, single: null };

  it('keeps the stored 1st or 2nd round the page left out, in order', () => {
    expect(keepKnownRounds([two], [one, two])).toEqual([one, two]);
    expect(keepKnownRounds([one], [one, two])).toEqual([one, two]);
  });

  it('takes the price the page states for the auction it did not date', () => {
    const merged = keepKnownRounds([two], [one, two], { ...none, first: d('95') });

    expect(merged.map((r) => r.minimumPrice?.toString())).toEqual(['95', '80']);
    expect(
      keepKnownRounds([one], [one, two], { ...none, second: d('70') })[1]?.minimumPrice,
    ).toEqual(d('70'));
  });

  it('drops a stored round whose date does not fit the order: stale, or a guessed label', () => {
    // The 2nd auction's date stored as the 1st, with a price.
    const guessed = round('1º Leilão', '2026-03-16T13:00:00Z', '100');

    expect(keepKnownRounds([two], [guessed])).toEqual([two]);
    // A stored 2nd that is not after the page's 1st is stale the same way.
    expect(keepKnownRounds([one], [round('2º Leilão', '2026-03-10T13:00:00Z', '80')])).toEqual([
      one,
    ]);
  });

  it('drops a lone unpriced round (one backfilled date), even when the page moved the date', () => {
    const guessed = round('1º Leilão', '2026-03-12T13:00:00Z');

    expect(keepKnownRounds([two], [guessed])).toEqual([two]);
    // Two backfilled dates were never ambiguous: the 1st is kept without a price.
    const first = round('1º Leilão', '2026-03-10T13:00:00Z');
    expect(keepKnownRounds([two], [first, round('2º Leilão', '2026-03-16T13:00:00Z')])).toEqual([
      first,
      two,
    ]);
  });

  it('adds nothing without a stored date, or to a page that made no SFI round', () => {
    expect(keepKnownRounds([two], [round('1º Leilão', null, '100')])).toEqual([two]);
    expect(keepKnownRounds([], [one, two])).toEqual([]);
    expect(keepKnownRounds([round('Licitação', '2026-03-12T00:00:00Z')], [one, two])).toHaveLength(
      1,
    );
  });
});

describe('the list’s later price of a round (BR-004-06, DL-004-01)', () => {
  const collected = round('1º Leilão', '2026-03-10T13:00:00Z', '100');
  const overridden = { ...collected, listPrice: d('90') };

  it('is the price of that round, over the page’s, and of no other', () => {
    const next = round('2º Leilão', '2026-03-16T13:00:00Z', '80');

    expect(roundPrice(collected)).toEqual(d('100'));
    expect(roundPrice(overridden)).toEqual(d('90'));
    expect(currentMinimumPrice([overridden, next], d('1'), NOW)).toEqual(d('80'));
    expect(
      currentMinimumPrice([overridden, next], d('1'), new Date('2026-03-10T12:00:00Z')),
    ).toEqual(d('90'));
  });

  it('stays whatever a later page states: the old figure, the list’s, another, or none', () => {
    for (const page of ['100', '90.00', '95', null]) {
      const next = [round('1º Leilão', '2026-03-10T13:00:00Z', page)];

      const [merged] = keepKnownRounds(next, [overridden]);

      expect(merged?.listPrice).toEqual(d('90'));
      expect(merged?.minimumPrice?.toString()).toBe(page === null ? '100' : d(page).toString());
    }
  });

  it('follows an auction to its corrected label (the same date), and no other', () => {
    const guessed = { ...round('1º Leilão', '2026-03-16T13:00:00Z'), listPrice: d('90') };
    const second = round('2º Leilão', '2026-03-16T13:00:00Z', '80');

    expect(keepKnownRounds([second], [guessed])).toEqual([{ ...second, listPrice: d('90') }]);
    // Another date is another auction (or a moved one): nothing says the figure is its.
    const moved = round('2º Leilão', '2026-03-17T13:00:00Z', '80');
    expect(keepKnownRounds([moved], [guessed])).toEqual([moved]);
    // A round the page still names keeps its own figure.
    const direct = round('Venda Direta', null, '70');
    expect(keepKnownRounds([direct], [guessed])).toEqual([direct]);
  });

  it('stays with a round the page does not date, whatever price is stated for it', () => {
    const two = round('2º Leilão', '2026-03-16T13:00:00Z', '80');
    const none = { first: null, second: null, single: null };

    expect(keepKnownRounds([two], [overridden, two])[0]).toEqual(overridden);
    expect(keepKnownRounds([two], [overridden, two], { ...none, first: d('90') })[0]).toEqual({
      ...overridden,
      minimumPrice: d('90'),
    });
  });
});

describe('roundBefore', () => {
  const first = round('1º Leilão', '2026-03-10T13:00:00Z');
  const second = round('2º Leilão', '2026-03-16T13:00:00Z');
  const open = round('Venda Direta', null);

  it('is the dated round that ended last before the given one', () => {
    expect(roundBefore([second, first], second)).toBe(first);
    expect(roundBefore([first, second, open], open)).toBe(second);
    expect(roundBefore([second, first, open], open)).toBe(second);
  });

  it('is null for the first round, and an open-ended round is before none', () => {
    expect(roundBefore([first, second], first)).toBeNull();
    expect(roundBefore([open, first], first)).toBeNull();
  });
});

describe('roundOfList (BR-004-07)', () => {
  const first = round('1º Leilão', '2026-03-10T13:00:00Z', '100'); // 10h00 Brasília
  const second = round('2º Leilão', '2026-03-16T13:00:00Z', '80');

  it('is the round current at 00h00 Brasília of the list’s day, whenever it is applied', () => {
    expect(roundOfList([first, second], '2026-03-10')).toBe(first);
    expect(roundOfList([first, second], '2026-03-11')).toBe(second);
    expect(roundOfList([first, second], '2026-03-17')).toBeNull();
    expect(roundOfList([], '2026-03-10')).toBeNull();
  });
});

describe('roundStandings (BR-005-18)', () => {
  const first = { label: '1º Leilão', minimumPrice: null, date: new Date('2026-03-10T13:00:00Z') };
  const second = { label: '2º Leilão', minimumPrice: null, date: new Date('2026-03-16T13:00:00Z') };
  const open = { label: 'Venda Direta', minimumPrice: null, date: null };

  it('marks the running round current and the earlier ones past', () => {
    expect(roundStandings([first, second], new Date('2026-03-09T00:00:00Z'))).toEqual([
      { round: first, current: true, past: false },
      { round: second, current: false, past: false },
    ]);
  });

  it('takes the current round a caller already computed, the same one it would find', () => {
    const now = new Date('2026-03-09T00:00:00Z');

    expect(roundStandings([first, second], now, currentRound([first, second], now))).toEqual(
      roundStandings([first, second], now),
    );
    // a caller that says none is current gets none, whatever the dates
    expect(roundStandings([first, second], now, null).map((s) => s.current)).toEqual([
      false,
      false,
    ]);
  });

  it('counts a round whose date is exactly now as past, and the next as current', () => {
    expect(roundStandings([first, second], first.date)).toEqual([
      { round: first, current: false, past: true },
      { round: second, current: true, past: false },
    ]);
  });

  it('has no current round once all passed, and never calls an open-ended round past', () => {
    const late = new Date('2027-01-01T00:00:00Z');
    expect(roundStandings([first, second], late).map((s) => [s.current, s.past])).toEqual([
      [false, true],
      [false, true],
    ]);
    expect(roundStandings([open], late)).toEqual([{ round: open, current: true, past: false }]);
  });

  it('is empty without rounds', () => {
    expect(roundStandings([], first.date)).toEqual([]);
  });
});
