// SPEC-008 BR-008-18: what a property's change entries amount to over one window. Every expected
// value is written by hand from the entries of its case (TS-04).
import { describe, expect, it } from 'vitest';
import type { ChangeType, ChangeValue } from '../../auctions/domain/change-types.js';
import { type DigestChangeEntry, netChanges } from './net-changes.js';

/** 2026-03-<day> <hour>:00 UTC. */
const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 2, day, hour));

/** The window of most cases: after the 10th at 12h, up to the 11th at 12h. */
const WINDOW = { since: at(10), upTo: at(11) };

const FIELDS: Partial<Record<ChangeType, string>> = {
  NEW: 'available',
  RETURNED: 'available',
  BECAME_UNAVAILABLE: 'available',
  PRICE_DROPPED: 'currentMinimumPrice',
  PRICE_RAISED: 'currentMinimumPrice',
  STARTED_FINANCING: 'paymentMethods',
  STOPPED_FINANCING: 'paymentMethods',
  STARTED_FGTS: 'paymentMethods',
  STOPPED_FGTS: 'paymentMethods',
  MODALITY_OR_ROUND_CHANGED: 'modality',
  NEW_DATE: 'roundDates',
  OTHER_FIELD: 'paymentMethods',
};

function entry(
  type: ChangeType,
  createdAt: Date,
  oldValue: ChangeValue = null,
  newValue: ChangeValue = null,
  field = FIELDS[type] ?? 'other',
): DigestChangeEntry {
  return { propertyCode: 'P1', type, field, oldValue, newValue, createdAt };
}

const drop = (createdAt: Date, from: string, to: string) =>
  entry('PRICE_DROPPED', createdAt, from, to);
const rise = (createdAt: Date, from: string, to: string) =>
  entry('PRICE_RAISED', createdAt, from, to);
const removed = (createdAt: Date) => entry('BECAME_UNAVAILABLE', createdAt, true, false);
const returned = (createdAt: Date) => entry('RETURNED', createdAt, false, true);
const listed = (createdAt: Date) => entry('NEW', createdAt, null, true);

const net = (entries: DigestChangeEntry[]) => netChanges(entries, WINDOW);
const NOTHING = { changes: [], appearedAt: null, removedAt: null };

describe('netChanges: the window', () => {
  it('BR-008-24: reads entries after `since` and up to `upTo`, the upper bound included', () => {
    const before = drop(at(10), '100.00', '90.00'); // exactly `since`: told last time
    const after = drop(new Date(at(11).getTime() + 1), '90.00', '10.00'); // after `upTo`
    const last = drop(at(11), '90.00', '80.00'); // exactly `upTo`
    expect(net([before, last, after]).changes).toEqual([
      {
        type: 'PRICE_DROPPED',
        field: 'currentMinimumPrice',
        oldValue: '90.00',
        newValue: '80.00',
        at: at(11),
      },
    ]);
  });

  it('BR-008-24: an empty window has nothing', () => {
    expect(
      netChanges([drop(at(10, 13), '100.00', '90.00')], { since: at(11), upTo: at(11) }),
    ).toEqual(NOTHING);
  });
});

describe('netChanges: price', () => {
  it('BR-008-18: a price drop is reported with the old and the new price', () => {
    expect(net([drop(at(10, 13), '100000.00', '90000.00')]).changes).toEqual([
      {
        type: 'PRICE_DROPPED',
        field: 'currentMinimumPrice',
        oldValue: '100000.00',
        newValue: '90000.00',
        at: at(10, 13),
      },
    ]);
  });

  it('BR-008-19: two drops collapse to one, oldest old value and newest new value', () => {
    // Given out of order on purpose: 100 -> 90 at 13h, then 90 -> 80 at 14h.
    const entries = [drop(at(10, 14), '90.00', '80.00'), drop(at(10, 13), '100.00', '90.00')];
    expect(net(entries).changes).toEqual([
      {
        type: 'PRICE_DROPPED',
        field: 'currentMinimumPrice',
        oldValue: '100.00',
        newValue: '80.00',
        at: at(10, 14),
      },
    ]);
  });

  it('BR-008-18: a drop that a later rise takes back to the same price is not reported', () => {
    expect(net([drop(at(10, 13), '100.00', '80.00'), rise(at(10, 14), '80.00', '100.00')])).toEqual(
      NOTHING,
    );
  });

  it('BR-008-18: a drop that a later rise takes above the old price is not reported', () => {
    expect(net([drop(at(10, 13), '100.00', '80.00'), rise(at(10, 14), '80.00', '120.00')])).toEqual(
      NOTHING,
    );
  });

  it('BR-008-18: a drop partly reversed is still a drop, to the price it ends at', () => {
    const entries = [drop(at(10, 13), '100.00', '80.00'), rise(at(10, 14), '80.00', '90.00')];
    expect(net(entries).changes).toEqual([
      {
        type: 'PRICE_DROPPED',
        field: 'currentMinimumPrice',
        oldValue: '100.00',
        newValue: '90.00',
        at: at(10, 14),
      },
    ]);
  });

  it('BR-008-18: a rise followed by a smaller drop leaves the price higher: nothing', () => {
    expect(
      net([rise(at(10, 13), '100.00', '120.00'), drop(at(10, 14), '120.00', '110.00')]),
    ).toEqual(NOTHING);
  });

  it('AR-17: prices are compared as decimals, not as text (999.99 is below 1000.00)', () => {
    expect(net([drop(at(10, 13), '1000.00', '999.99')]).changes).toHaveLength(1);
  });

  it('BR-008-18: a rise alone is not reported', () => {
    expect(net([rise(at(10, 13), '100.00', '120.00')])).toEqual(NOTHING);
  });

  it('BR-008-18: an entry without both prices reports no drop', () => {
    expect(net([entry('PRICE_DROPPED', at(10, 13), null, '90.00')])).toEqual(NOTHING);
    expect(net([entry('PRICE_DROPPED', at(10, 13), '90.00', null)])).toEqual(NOTHING);
  });
});

describe.each([
  ['STARTED_FINANCING', 'STOPPED_FINANCING'],
  ['STARTED_FGTS', 'STOPPED_FGTS'],
] as const)('netChanges: %s', (started, stopped) => {
  const start = (createdAt: Date, from = 'a', to = 'a,b') => entry(started, createdAt, from, to);
  const stop = (createdAt: Date, from = 'a,b', to = 'a') => entry(stopped, createdAt, from, to);

  it('BR-008-18: is reported', () => {
    expect(net([start(at(10, 13))]).changes).toEqual([
      { type: started, field: 'paymentMethods', oldValue: 'a', newValue: 'a,b', at: at(10, 13) },
    ]);
  });

  it('BR-008-18: started and stopped again is not reported', () => {
    expect(net([start(at(10, 13)), stop(at(10, 14))])).toEqual(NOTHING);
  });

  it('BR-008-18: stopped and started again is no net change: not reported', () => {
    expect(net([stop(at(10, 13)), start(at(10, 14))])).toEqual(NOTHING);
  });

  it('BR-008-18: a stop alone is not reported', () => {
    expect(net([stop(at(10, 13))])).toEqual(NOTHING);
  });

  it('BR-008-19: started, stopped, started again is one change from the first to the last', () => {
    const entries = [
      start(at(10, 13), 'x', 'x,b'),
      stop(at(10, 14)),
      start(at(10, 15), 'a', 'a,b'),
    ];
    expect(net(entries).changes).toEqual([
      { type: started, field: 'paymentMethods', oldValue: 'x', newValue: 'a,b', at: at(10, 15) },
    ]);
  });
});

describe('netChanges: modality, round and date', () => {
  const modality = (createdAt: Date, from: string, to: string, field = 'modality') =>
    entry('MODALITY_OR_ROUND_CHANGED', createdAt, from, to, field);

  it('BR-008-19: two changes of the modality collapse to one', () => {
    expect(net([modality(at(10, 13), 'A', 'B'), modality(at(10, 14), 'B', 'C')]).changes).toEqual([
      {
        type: 'MODALITY_OR_ROUND_CHANGED',
        field: 'modality',
        oldValue: 'A',
        newValue: 'C',
        at: at(10, 14),
      },
    ]);
  });

  it('BR-008-18: a modality that goes back to what it was is not reported', () => {
    expect(net([modality(at(10, 13), 'A', 'B'), modality(at(10, 14), 'B', 'A')])).toEqual(NOTHING);
  });

  it('BR-008-18: of two fields that changed, the newest one gives the values', () => {
    const entries = [
      modality(at(10, 13), 'A', 'B'),
      modality(at(10, 14), '1º Leilão', '2º Leilão', 'currentRound'),
    ];
    expect(net(entries).changes).toEqual([
      {
        type: 'MODALITY_OR_ROUND_CHANGED',
        field: 'currentRound',
        oldValue: '1º Leilão',
        newValue: '2º Leilão',
        at: at(10, 14),
      },
    ]);
  });

  it('BR-008-18: a field that went back does not hide another that changed', () => {
    const entries = [
      modality(at(10, 13), '1º Leilão', '2º Leilão', 'currentRound'),
      modality(at(10, 14), 'A', 'B'),
      modality(at(10, 15), 'B', 'A'),
    ];
    expect(net(entries).changes).toEqual([
      {
        type: 'MODALITY_OR_ROUND_CHANGED',
        field: 'currentRound',
        oldValue: '1º Leilão',
        newValue: '2º Leilão',
        at: at(10, 13),
      },
    ]);
  });

  it('BR-008-18: the newest change wins whatever field was seen first', () => {
    const entries = [
      modality(at(10, 13), 'r0', 'r1', 'rounds'),
      modality(at(10, 14), 'A', 'B'),
      modality(at(10, 15), 'r1', 'r2', 'rounds'),
    ];
    expect(net(entries).changes).toEqual([
      {
        type: 'MODALITY_OR_ROUND_CHANGED',
        field: 'rounds',
        oldValue: 'r0',
        newValue: 'r2',
        at: at(10, 15),
      },
    ]);
  });

  it('BR-008-18: a new date is reported, and one moved back is not', () => {
    const moved = entry('NEW_DATE', at(10, 13), 'd1', 'd2');
    expect(net([moved]).changes).toEqual([
      { type: 'NEW_DATE', field: 'roundDates', oldValue: 'd1', newValue: 'd2', at: at(10, 13) },
    ]);
    expect(net([moved, entry('NEW_DATE', at(10, 14), 'd2', 'd1')])).toEqual(NOTHING);
  });
});

describe('netChanges: availability', () => {
  it('BR-008-18: other types (history only) report nothing', () => {
    expect(net([entry('OTHER_FIELD', at(10, 13), 'a', 'b')])).toEqual(NOTHING);
  });

  it('BR-008-18: a property that left reports that only; other changes are moot', () => {
    const entries = [drop(at(10, 13), '100.00', '90.00'), removed(at(10, 14))];
    expect(net(entries)).toEqual({
      changes: [
        {
          type: 'BECAME_UNAVAILABLE',
          field: 'available',
          oldValue: true,
          newValue: false,
          at: at(10, 14),
        },
      ],
      appearedAt: null,
      removedAt: at(10, 14),
    });
  });

  it('BR-008-18: a property that returned reports that, with what else changed', () => {
    const entries = [returned(at(10, 13)), drop(at(10, 13), '100.00', '90.00')];
    expect(net(entries)).toEqual({
      changes: [
        { type: 'RETURNED', field: 'available', oldValue: false, newValue: true, at: at(10, 13) },
        {
          type: 'PRICE_DROPPED',
          field: 'currentMinimumPrice',
          oldValue: '100.00',
          newValue: '90.00',
          at: at(10, 13),
        },
      ],
      appearedAt: at(10, 13),
      removedAt: null,
    });
  });

  it('BR-008-18: left and came back in one window is no availability change', () => {
    const entries = [
      removed(at(10, 13)),
      returned(at(10, 14)),
      drop(at(10, 14), '100.00', '90.00'),
    ];
    expect(net(entries)).toEqual({
      changes: [
        {
          type: 'PRICE_DROPPED',
          field: 'currentMinimumPrice',
          oldValue: '100.00',
          newValue: '90.00',
          at: at(10, 14),
        },
      ],
      appearedAt: at(10, 14),
      removedAt: null,
    });
  });

  it('BR-008-18: came back and left in one window reports nothing', () => {
    const entries = [
      returned(at(10, 13)),
      drop(at(10, 13), '100.00', '90.00'),
      removed(at(10, 14)),
    ];
    expect(net(entries)).toEqual({ changes: [], appearedAt: at(10, 13), removedAt: null });
  });

  it('BR-008-16: a newly listed property is marked as appeared, with no change to report', () => {
    expect(net([listed(at(10, 13))])).toEqual({
      changes: [],
      appearedAt: at(10, 13),
      removedAt: null,
    });
    expect(net([listed(at(10, 13)), removed(at(10, 14))])).toEqual({
      changes: [],
      appearedAt: at(10, 13),
      removedAt: null,
    });
  });
});
