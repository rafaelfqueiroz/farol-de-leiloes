// SPEC-008 BR-008-15..19, BR-008-24, BR-008-26, BR-008-27, DL-008-17..20 (#8): what one account's daily digest holds. Every expected value is written by hand from the
// entries of its case (TS-04).
import { describe, expect, it } from 'vitest';
import type { ChangeType, ChangeValue } from '../../auctions/domain/change-types.js';
import { composeDigest, type DigestAlertFilter, type DigestInput } from './digest.js';
import type { DigestChangeEntry } from './net-changes.js';
import {
  eventOf,
  type EventType,
  type NotificationEvent,
  turnedOnAt as lastTurnedOnAt,
} from './notification-events.js';

/** 2026-03-<day> <hour>:00 UTC. */
const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 2, day, hour));
const PREVIOUS = at(10);
const UP_TO = at(11);
const LONG_AGO = at(1);

function entry(
  code: string,
  type: ChangeType,
  createdAt: Date,
  oldValue: ChangeValue = null,
  newValue: ChangeValue = null,
  field = 'field',
): DigestChangeEntry {
  return { propertyCode: code, type, field, oldValue, newValue, createdAt };
}
const drop = (code: string, createdAt = at(10, 13), from = '100.00', to = '90.00') =>
  entry(code, 'PRICE_DROPPED', createdAt, from, to, 'currentMinimumPrice');
const removed = (code: string, createdAt = at(10, 13)) =>
  entry(code, 'BECAME_UNAVAILABLE', createdAt, true, false, 'available');
const returned = (code: string, createdAt = at(10, 13)) =>
  entry(code, 'RETURNED', createdAt, false, true, 'available');
const listed = (code: string, createdAt = at(10, 13)) =>
  entry(code, 'NEW', createdAt, null, true, 'available');

const PRICE = 'currentMinimumPrice';
const DROPPED = {
  type: 'PRICE_DROPPED',
  field: PRICE,
  oldValue: '100.00',
  newValue: '90.00',
  at: at(10, 13),
};
const GONE = {
  type: 'BECAME_UNAVAILABLE',
  field: 'available',
  oldValue: true,
  newValue: false,
  at: at(10, 13),
};
const BACK = {
  type: 'RETURNED',
  field: 'available',
  oldValue: false,
  newValue: true,
  at: at(10, 13),
};

const FAVORITE = { kind: 'FAVORITE' };
const filterReason = (filterId: string) => ({ kind: 'FILTER', filterId });

const favorite = (code: string, addedAt = LONG_AGO) => ({ code, addedAt });

/** A filter on since long ago; every list is given by the case. */
function filter(filterId: string, parts: Partial<DigestAlertFilter> = {}): DigestAlertFilter {
  return { filterId, known: [], following: [], matching: [], enabledAt: LONG_AGO, ...parts };
}
/** A filter that already follows `codes` and still matches them. */
const following = (filterId: string, ...codes: string[]) =>
  filter(filterId, { known: codes, following: codes, matching: codes });

/** The two event types of the preferences page, as the cases turn them. */
const BOTH_ON = { savedFilterNewProperties: true, followedPropertyChanges: true };
const NEW_OFF = { savedFilterNewProperties: false, followedPropertyChanges: true };
const CHANGES_OFF = { savedFilterNewProperties: true, followedPropertyChanges: false };
const BOTH_OFF = { savedFilterNewProperties: false, followedPropertyChanges: false };

function compose(input: Partial<DigestInput>) {
  return composeDigest({
    favorites: [],
    filters: [],
    changes: [],
    properties: new Map(),
    previousDigestAt: PREVIOUS,
    upTo: UP_TO,
    sectionLimit: 10,
    enabled: BOTH_ON,
    ...input,
  });
}

/** The followed-changes section holding exactly `items`. */
const followed = (...items: object[]) => ({
  kind: 'FOLLOWED_CHANGES',
  items,
  total: items.length,
});
const filterSection = (filterId: string, ...items: object[]) => ({
  kind: 'FILTER',
  filterId,
  items,
  total: items.length,
});
const changed = (code: string, reasons: object[], ...changes: { at: Date }[]) => ({
  code,
  kind: 'CHANGED',
  changes,
  reasons,
  changedAt: changes.reduce((newest, c) => (c.at > newest ? c.at : newest), new Date(0)),
});
const fresh = (code: string, filterId: string, changedAt: Date | null = null) => ({
  code,
  kind: 'NEW',
  changes: [],
  reasons: [filterReason(filterId)],
  changedAt,
});

describe('composeDigest: nothing to report', () => {
  it('BR-008-26: an account with nothing has no section at all', () => {
    expect(compose({}).sections).toEqual([]);
  });

  it('BR-008-26: followed properties with no change make no section', () => {
    const result = compose({ favorites: [favorite('A')], filters: [following('F1', 'B')] });
    expect(result.sections).toEqual([]);
  });

  it('BR-008-18: a change of a property nobody follows is not reported', () => {
    expect(compose({ favorites: [favorite('A')], changes: [drop('Z')] }).sections).toEqual([]);
  });

  it('BR-008-18: a price rise of a followed property is not reported', () => {
    const rise = entry('A', 'PRICE_RAISED', at(10, 13), '90.00', '100.00', 'currentMinimumPrice');
    expect(compose({ favorites: [favorite('A')], changes: [rise] }).sections).toEqual([]);
  });
});

describe('composeDigest: followed properties', () => {
  it('BR-008-17: a change of a favorite goes to the followed-changes section', () => {
    const result = compose({ favorites: [favorite('A')], changes: [drop('A')] });
    expect(result.sections).toEqual([followed(changed('A', [FAVORITE], DROPPED))]);
  });

  it('BR-008-17: a change of a property a filter follows goes there too', () => {
    const result = compose({ filters: [following('F1', 'A')], changes: [drop('A')] });
    expect(result.sections).toEqual([followed(changed('A', [filterReason('F1')], DROPPED))]);
  });

  it('BR-008-24: a change before the previous digest was already told', () => {
    const result = compose({ favorites: [favorite('A')], changes: [drop('A', at(9))] });
    expect(result.sections).toEqual([]);
  });

  it('BR-008-24: a change before the property was favorited is not reported', () => {
    const result = compose({ favorites: [favorite('A', at(10, 14))], changes: [drop('A')] });
    expect(result.sections).toEqual([]);
  });

  it('BR-008-24: with no previous digest, the window starts when the follow did', () => {
    const changes = [drop('A', at(2)), drop('B', at(2))];
    const result = compose({
      previousDigestAt: null,
      favorites: [favorite('A', LONG_AGO), favorite('B', at(3))],
      changes,
    });
    const old = {
      type: 'PRICE_DROPPED',
      field: PRICE,
      oldValue: '100.00',
      newValue: '90.00',
      at: at(2),
    };
    expect(result.sections).toEqual([followed(changed('A', [FAVORITE], old))]);
  });

  it('DL-008-17: a resumed account gets only what happened after it resumed', () => {
    const changes = [drop('A', at(10, 13)), drop('B', at(10, 15))];
    const favorites = [favorite('A'), favorite('B')];
    const result = compose({ favorites, changes, notBefore: at(10, 14) });
    const after = {
      type: 'PRICE_DROPPED',
      field: PRICE,
      oldValue: '100.00',
      newValue: '90.00',
      at: at(10, 15),
    };
    expect(result.sections).toEqual([followed(changed('B', [FAVORITE], after))]);
  });

  it('DL-008-17: a resume instant older than the previous digest changes nothing', () => {
    const result = compose({
      favorites: [favorite('A')],
      changes: [drop('A', at(9))],
      notBefore: at(5),
    });
    expect(result.sections).toEqual([]);
  });

  it('BR-008-18, DL-008-20: a favorite that left and is back is reported as returned', () => {
    const result = compose({ favorites: [favorite('A')], changes: [returned('A')] });
    expect(result.sections).toEqual([followed(changed('A', [FAVORITE], BACK))]);
  });

  it('BR-008-18, DL-008-20: a filter is never told a property returned', () => {
    const result = compose({ filters: [following('F1', 'A')], changes: [returned('A')] });
    expect(result.sections).toEqual([]);
  });

  it('BR-008-17: one that stops matching because of a change is told once, then dropped', () => {
    const before = filter('F1', { known: ['A'], following: ['A'], matching: [] });
    const result = compose({ filters: [before], changes: [removed('A')] });
    expect(result.sections).toEqual([followed(changed('A', [filterReason('F1')], GONE))]);
    expect(result.nextFilterStates).toEqual([{ filterId: 'F1', known: ['A'], following: [] }]);
  });

  it('BR-008-17: one a later import took out, after the window, stays followed for the next run', () => {
    const before = filter('F1', { known: ['A', 'B'], following: ['A', 'B'], matching: [] });
    const result = compose({ filters: [before], changes: [removed('A', at(11, 13))] });

    expect(result.sections).toEqual([]);
    expect(result.nextFilterStates).toEqual([
      { filterId: 'F1', known: ['A', 'B'], following: ['A'] },
    ]);
  });

  it('BR-008-17: a later entry follows nothing that was not followed', () => {
    const before = filter('F1', { known: ['A'], following: [], matching: [] });
    const result = compose({ filters: [before], changes: [removed('A', at(11, 13))] });

    expect(result.nextFilterStates).toEqual([{ filterId: 'F1', known: ['A'], following: [] }]);
  });

  it('BR-008-17: one that stops matching with no reported change is dropped silently', () => {
    const before = filter('F1', { known: ['A'], following: ['A'], matching: [] });
    const result = compose({ filters: [before] });
    expect(result.sections).toEqual([]);
    expect(result.nextFilterStates).toEqual([{ filterId: 'F1', known: ['A'], following: [] }]);
  });
});

describe('composeDigest: a property already over when Caixa removed it (BR-008-17, DL-008-18)', () => {
  const rounds = (...dates: (Date | null)[]) => ({ rounds: dates.map((date) => ({ date })) });
  const run = (facts: { rounds: { date: Date | null }[] } | undefined) =>
    compose({
      filters: [filter('F1', { known: ['A'], following: ['A'] })],
      changes: [removed('A')],
      properties: new Map(facts ? [['A', facts]] : []),
    }).sections;
  const told = [followed(changed('A', [filterReason('F1')], GONE))];

  it('is not reported for a saved filter when every round had passed', () => {
    expect(run(rounds(at(5), at(8)))).toEqual([]);
  });

  it('a round ending at the very instant of the removal has passed', () => {
    expect(run(rounds(at(10, 13)))).toEqual([]);
  });

  it('is reported when a round was still ahead', () => {
    expect(run(rounds(at(5), new Date(at(10, 13).getTime() + 1)))).toEqual(told);
  });

  it('is reported when a round had no date', () => {
    expect(run(rounds(at(5), null))).toEqual(told);
  });

  it('is reported when no round was ever collected, or the property is unknown', () => {
    expect(run(rounds())).toEqual(told);
    expect(run(undefined)).toEqual(told);
  });

  it('is reported for a favorite, naming the favorite only', () => {
    const result = compose({
      favorites: [favorite('A')],
      filters: [filter('F1', { known: ['A'], following: ['A'] })],
      changes: [removed('A')],
      properties: new Map([['A', rounds(at(5))]]),
    });
    expect(result.sections).toEqual([followed(changed('A', [FAVORITE], GONE))]);
  });

  it('a property that merely passed its date is not reported, it just stops being followed', () => {
    const result = compose({
      filters: [filter('F1', { known: ['A'], following: ['A'], matching: [] })],
      properties: new Map([['A', rounds(at(10, 13))]]),
    });
    expect(result.sections).toEqual([]);
    expect(result.nextFilterStates).toEqual([{ filterId: 'F1', known: ['A'], following: [] }]);
  });
});

describe('composeDigest: first match of a filter', () => {
  const matched = (...codes: string[]) => filter('F1', { matching: codes });

  it('BR-008-16: a property with newly collected data appears as new', () => {
    const result = compose({ filters: [matched('A')] });
    expect(result.sections).toEqual([filterSection('F1', fresh('A', 'F1'))]);
  });

  it('BR-008-16: a newly listed property appears as new', () => {
    const result = compose({ filters: [matched('A')], changes: [listed('A')] });
    expect(result.sections).toEqual([filterSection('F1', fresh('A', 'F1', at(10, 13)))]);
  });

  it('BR-008-16: a price drop into the range is reported as changed, under the filter', () => {
    const result = compose({ filters: [matched('A')], changes: [drop('A')] });
    expect(result.sections).toEqual([
      filterSection('F1', changed('A', [filterReason('F1')], DROPPED)),
    ]);
  });

  it('BR-008-16: a returned property is new, even with a lower price', () => {
    const result = compose({ filters: [matched('A')], changes: [returned('A'), drop('A')] });
    expect(result.sections).toEqual([filterSection('F1', fresh('A', 'F1', at(10, 13)))]);
  });

  it('BR-008-16, DL-008-19: a price rise into the range is new', () => {
    const rise = entry('A', 'PRICE_RAISED', at(10, 13), '90.00', '100.00', 'currentMinimumPrice');
    const result = compose({ filters: [matched('A')], changes: [rise] });
    expect(result.sections).toEqual([filterSection('F1', fresh('A', 'F1'))]);
  });

  it('BR-008-16: a change before the alerts were turned on does not make it changed', () => {
    const late = filter('F1', { matching: ['A'], enabledAt: at(10, 14) });
    const result = compose({ filters: [late], changes: [drop('A')] });
    expect(result.sections).toEqual([filterSection('F1', fresh('A', 'F1'))]);
  });

  it('BR-008-15: what was matching when the alerts were turned on is never new', () => {
    const result = compose({ filters: [following('F1', 'A', 'B')] });
    expect(result.sections).toEqual([]);
  });

  it('BR-008-16: a known property is never new again, even after it stopped matching', () => {
    const back = filter('F1', { known: ['A'], following: [], matching: ['A'] });
    const result = compose({ filters: [back], changes: [drop('A')] });
    expect(result.sections).toEqual([]);
    expect(result.nextFilterStates).toEqual([{ filterId: 'F1', known: ['A'], following: ['A'] }]);
  });

  it('BR-008-16: a code followed but never recorded as known is told once, as a first match', () => {
    const state = filter('F1', { following: ['A'], matching: ['A'] });
    const result = compose({ filters: [state], changes: [drop('A')] });
    expect(result.sections).toEqual([
      filterSection('F1', changed('A', [filterReason('F1')], DROPPED)),
    ]);
  });

  it('BR-008-17: known grows with what matches and following is what matches now', () => {
    const state = filter('F1', {
      known: ['A', 'B'],
      following: ['B'],
      matching: ['C', 'B', 'C'],
    });
    const given = structuredClone(state);
    const result = compose({ filters: [state] });
    expect(result.nextFilterStates).toEqual([
      { filterId: 'F1', known: ['A', 'B', 'C'], following: ['C', 'B'] },
    ]);
    // A code listed twice is one item, and the input is not touched.
    expect(result.sections).toEqual([filterSection('F1', fresh('C', 'F1'))]);
    expect(state).toEqual(given);
  });
});

describe('composeDigest: one item per change (BR-008-19)', () => {
  it('a favorite that a filter also follows is one item naming both', () => {
    const result = compose({
      favorites: [favorite('A')],
      filters: [following('F1', 'A')],
      changes: [drop('A')],
    });
    expect(result.sections).toEqual([
      followed(changed('A', [FAVORITE, filterReason('F1')], DROPPED)),
    ]);
  });

  it('two filters that follow it give one item naming both', () => {
    const result = compose({
      filters: [following('F1', 'A'), following('F2', 'A')],
      changes: [drop('A')],
    });
    expect(result.sections).toEqual([
      followed(changed('A', [filterReason('F1'), filterReason('F2')], DROPPED)),
    ]);
  });

  it('two first matches by a change give one followed item, not one per filter', () => {
    const result = compose({
      filters: [filter('F1', { matching: ['A'] }), filter('F2', { matching: ['A'] })],
      changes: [drop('A')],
    });
    expect(result.sections).toEqual([
      followed(changed('A', [filterReason('F1'), filterReason('F2')], DROPPED)),
    ]);
  });

  it('a favorite that a filter matches first by a change is one followed item', () => {
    const result = compose({
      favorites: [favorite('A')],
      filters: [filter('F1', { matching: ['A'] })],
      changes: [drop('A')],
    });
    expect(result.sections).toEqual([
      followed(changed('A', [FAVORITE, filterReason('F1')], DROPPED)),
    ]);
  });

  it('every way of following is named, also one whose own window saw nothing', () => {
    const result = compose({
      favorites: [favorite('A', at(10, 14))],
      filters: [following('F1', 'A')],
      changes: [drop('A')],
    });
    expect(result.sections).toEqual([
      followed(changed('A', [FAVORITE, filterReason('F1')], DROPPED)),
    ]);
  });

  it('where windows differ, each change type is taken from the widest window that has it', () => {
    // The favorite was added at 14h: it sees 90 -> 80; the filter sees the whole 100 -> 80.
    const changes = [drop('A', at(10, 13)), drop('A', at(10, 15), '90.00', '80.00')];
    const result = compose({
      favorites: [favorite('A', at(10, 14))],
      filters: [following('F1', 'A')],
      changes,
    });
    expect(result.sections).toEqual([
      followed(
        changed('A', [FAVORITE, filterReason('F1')], {
          type: 'PRICE_DROPPED',
          field: PRICE,
          oldValue: '100.00',
          newValue: '80.00',
          at: at(10, 15),
        } as { at: Date }),
      ),
    ]);
  });

  it('a change only a narrower window shows is kept', () => {
    // 80 -> 100 -> 90: since the previous digest the price is higher; since the favorite, lower.
    const changes = [
      entry('A', 'PRICE_RAISED', at(10, 13), '80.00', '100.00', 'currentMinimumPrice'),
      drop('A', at(10, 15)),
    ];
    const result = compose({
      favorites: [favorite('A', at(10, 14))],
      filters: [following('F1', 'A')],
      changes,
    });
    expect(result.sections).toEqual([
      followed(
        changed('A', [FAVORITE, filterReason('F1')], {
          type: 'PRICE_DROPPED',
          field: PRICE,
          oldValue: '100.00',
          newValue: '90.00',
          at: at(10, 15),
        } as { at: Date }),
      ),
    ]);
  });

  it('a new property stays in every filter that matches it', () => {
    const result = compose({
      filters: [filter('F1', { matching: ['A'] }), filter('F2', { matching: ['A'] })],
    });
    expect(result.sections).toEqual([
      filterSection('F1', fresh('A', 'F1')),
      filterSection('F2', fresh('A', 'F2')),
    ]);
  });

  // BR-008-19, DL-008-20: a favorite's return appears once, also when a filter matches it anew.
  describe('a returned favorite that filters match for the first time', () => {
    const returnedAndMatched = (enabled: DigestInput['enabled']) =>
      compose({
        enabled,
        favorites: [favorite('A')],
        filters: [
          filter('F1', { matching: ['A', 'B'] }),
          filter('F2', { matching: ['A'], enabledAt: at(10, 14) }),
        ],
        changes: [returned('A'), returned('B')],
      });

    it('BR-008-19: is one followed item naming the favorite and every filter', () => {
      expect(returnedAndMatched(BOTH_ON).sections).toEqual([
        // B is nobody's favorite: it stays new in its filter, returned or not.
        filterSection('F1', fresh('B', 'F1', at(10, 13))),
        followed(changed('A', [FAVORITE, filterReason('F1'), filterReason('F2')], BACK)),
      ]);
    });

    it('BR-008-24: with changes off, is only new under each filter', () => {
      expect(returnedAndMatched(CHANGES_OFF).sections).toEqual([
        filterSection('F1', fresh('A', 'F1', at(10, 13)), fresh('B', 'F1', at(10, 13))),
        filterSection('F2', fresh('A', 'F2')),
      ]);
    });

    it('BR-008-24: with new properties off, is only the favorite returned', () => {
      expect(returnedAndMatched(NEW_OFF).sections).toEqual([
        followed(changed('A', [FAVORITE], BACK)),
      ]);
    });
  });
});

describe('composeDigest: sections (BR-008-27)', () => {
  it('keeps the total and caps the items, newest change first, then property code', () => {
    const codes = ['D', 'C', 'B', 'A', 'E'];
    const result = compose({
      sectionLimit: 3,
      favorites: codes.map((code) => favorite(code)),
      changes: [
        drop('D', at(10, 13)),
        drop('C', at(10, 15)),
        drop('B', at(10, 13)),
        drop('A', at(10, 13)),
        drop('E', at(10, 14)),
      ],
    });
    const section = result.sections[0];
    expect(section?.total).toBe(5);
    expect(section?.items.map((item) => item.code)).toEqual(['C', 'E', 'A']);
  });

  it('orders items of one instant by code, whatever order they come in', () => {
    const order = (codes: string[]) =>
      compose({
        favorites: codes.map((code) => favorite(code)),
        changes: codes.map((code) => drop(code)),
      }).sections[0]?.items.map((item) => item.code);
    expect(order(['A', 'B', 'C'])).toEqual(['A', 'B', 'C']);
    expect(order(['C', 'B', 'A'])).toEqual(['A', 'B', 'C']);
  });

  it('orders the new ones with a known instant first, then the others by code', () => {
    const result = compose({
      filters: [filter('F1', { matching: ['D', 'B', 'C', 'A'] })],
      changes: [listed('C', at(10, 13)), listed('D', at(10, 15))],
    });
    expect(result.sections[0]?.items.map((item) => item.code)).toEqual(['D', 'C', 'A', 'B']);
  });

  it('dates an item by its newest change', () => {
    const fgts = entry('A', 'STARTED_FGTS', at(10, 16), 'a', 'a,b', 'paymentMethods');
    const result = compose({ favorites: [favorite('A')], changes: [fgts, drop('A')] });
    expect(result.sections[0]?.items[0]?.changedAt).toEqual(at(10, 16));
    expect(result.sections[0]?.items[0]?.changes.map((change) => change.type)).toEqual([
      'PRICE_DROPPED',
      'STARTED_FGTS',
    ]);
  });

  it('gives one section per filter in their order, then the followed changes; empty ones out', () => {
    const result = compose({
      favorites: [favorite('Z')],
      filters: [filter('F2', { matching: ['A'] }), filter('F3'), filter('F1', { matching: ['B'] })],
      changes: [drop('Z')],
    });
    expect(result.sections).toEqual([
      filterSection('F2', fresh('A', 'F2')),
      filterSection('F1', fresh('B', 'F1')),
      followed(changed('Z', [FAVORITE], DROPPED)),
    ]);
  });
});

// BR-008-02, BR-008-06, BR-008-13, BR-008-24 and DL-008-17: each event type is turned off on its own.
// A filter's first match (new or changed) is "new properties in saved filters"; a change of a
// followed property is "changes in followed properties".
describe('composeDigest: what the person turned off', () => {
  /**
   * NEW1 first matches F1 with no change. CHG first matches F1 by a price drop. BOTH is a favorite
   * F1 first matches by a drop. TWICE first matches F1 and F2 by a drop. FAV is a favorite that
   * dropped, and HELD a property F2 already follows that dropped.
   */
  const mixed = (enabled: DigestInput['enabled']) =>
    compose({
      enabled,
      favorites: [favorite('BOTH'), favorite('FAV')],
      filters: [
        filter('F1', { matching: ['NEW1', 'CHG', 'BOTH', 'TWICE'] }),
        filter('F2', { known: ['HELD'], following: ['HELD'], matching: ['HELD', 'TWICE'] }),
      ],
      changes: ['CHG', 'BOTH', 'TWICE', 'FAV', 'HELD'].map((code) => drop(code)),
    });

  it('with both on, a first match followed in another way is a followed change', () => {
    expect(mixed(BOTH_ON).sections).toEqual([
      filterSection('F1', changed('CHG', [filterReason('F1')], DROPPED), fresh('NEW1', 'F1')),
      followed(
        changed('BOTH', [FAVORITE, filterReason('F1')], DROPPED),
        changed('FAV', [FAVORITE], DROPPED),
        changed('HELD', [filterReason('F2')], DROPPED),
        changed('TWICE', [filterReason('F1'), filterReason('F2')], DROPPED),
      ),
    ]);
  });

  it('with changes off, every first match stays in a filter section, once', () => {
    expect(mixed(CHANGES_OFF).sections).toEqual([
      filterSection(
        'F1',
        changed('BOTH', [filterReason('F1')], DROPPED),
        changed('CHG', [filterReason('F1')], DROPPED),
        changed('TWICE', [filterReason('F1'), filterReason('F2')], DROPPED),
        fresh('NEW1', 'F1'),
      ),
    ]);
  });

  it('with new properties off, only what was already followed is told, naming only that', () => {
    expect(mixed(NEW_OFF).sections).toEqual([
      followed(
        changed('BOTH', [FAVORITE], DROPPED),
        changed('FAV', [FAVORITE], DROPPED),
        changed('HELD', [filterReason('F2')], DROPPED),
      ),
    ]);
  });

  it('with both off there is no section', () => {
    expect(mixed(BOTH_OFF).sections).toEqual([]);
  });

  it('keeps the same state for the next digest whatever is turned off', () => {
    // known grows with everything matching, following is what matches now, in every case.
    const expected = [
      {
        filterId: 'F1',
        known: ['NEW1', 'CHG', 'BOTH', 'TWICE'],
        following: ['NEW1', 'CHG', 'BOTH', 'TWICE'],
      },
      { filterId: 'F2', known: ['HELD', 'TWICE'], following: ['HELD', 'TWICE'] },
    ];
    for (const enabled of [BOTH_ON, NEW_OFF, CHANGES_OFF, BOTH_OFF]) {
      expect(mixed(enabled).nextFilterStates).toEqual(expected);
    }
  });

  it('a change the favorite did not see is not told through a first match that is off', () => {
    // The favorite was added at 14h, after the drop: only F1's first match has it.
    const result = compose({
      enabled: NEW_OFF,
      favorites: [favorite('A', at(10, 14))],
      filters: [filter('F1', { matching: ['A'] })],
      changes: [drop('A')],
    });
    expect(result.sections).toEqual([]);
  });

  /** The next digest of the same filters: from the first one's state and cut-off. */
  const after = (round: ReturnType<typeof compose>, matching: string[]) => ({
    previousDigestAt: UP_TO,
    upTo: at(12),
    filters: round.nextFilterStates.map((state) => ({ ...state, matching, enabledAt: LONG_AGO })),
  });
  const LATER_DROP = {
    type: 'PRICE_DROPPED',
    field: PRICE,
    oldValue: '90.00',
    newValue: '80.00',
    at: at(11, 13),
  };

  it('DL-008-17: new properties turned on again tells only what matched since', () => {
    const changes = [drop('B', at(10, 13))];
    const first = compose({
      enabled: NEW_OFF,
      filters: [filter('F1', { matching: ['A', 'B'] })],
      changes,
    });
    expect(first.sections).toEqual([]);

    const second = compose({
      ...after(first, ['A', 'B', 'C']),
      changes: [...changes, listed('C', at(11, 13))],
    });
    expect(second.sections).toEqual([filterSection('F1', fresh('C', 'F1', at(11, 13)))]);
  });

  it('DL-008-17: changes turned on again tells only the changes since', () => {
    const favorites = [favorite('A'), favorite('B')];
    const changes = [drop('A', at(10, 13)), drop('B', at(10, 13))];
    const first = compose({ enabled: CHANGES_OFF, favorites, changes });
    expect(first.sections).toEqual([]);

    const second = compose({
      favorites,
      ...after(first, []),
      changes: [...changes, drop('A', at(11, 13), '90.00', '80.00')],
    });
    expect(second.sections).toEqual([followed(changed('A', [FAVORITE], LATER_DROP))]);
  });
});

// DL-008-17, BR-008-24: nothing is kept for a pause, first matches included.
describe('composeDigest: first matches of a resumed account', () => {
  const resumed = (changes: DigestChangeEntry[]) =>
    compose({
      filters: [filter('F1', { matching: ['A'] })],
      changes,
      notBefore: at(10, 14),
    });
  const recorded = [{ filterId: 'F1', known: ['A'], following: ['A'] }];

  it('DL-008-17: a property listed before the account resumed is not new, only recorded', () => {
    const result = resumed([listed('A', at(10, 13))]);
    expect(result.sections).toEqual([]);
    expect(result.nextFilterStates).toEqual(recorded);
  });

  it('DL-008-17: one that returned at the very instant of resuming is not told either', () => {
    expect(resumed([returned('A', at(10, 14))]).sections).toEqual([]);
  });

  it('DL-008-17: a drop before the account resumed does not make the property new', () => {
    const result = resumed([drop('A', at(10, 13))]);
    expect(result.sections).toEqual([]);
    expect(result.nextFilterStates).toEqual(recorded);
  });

  it('BR-008-16: listed again after resuming, it is new', () => {
    const changes = [listed('A', at(10, 13)), removed('A', at(10, 15)), returned('A', at(10, 16))];
    expect(resumed(changes).sections).toEqual([filterSection('F1', fresh('A', 'F1', at(10, 16)))]);
  });

  it('BR-008-16: newly collected data has no date, so `notBefore` alone does not hold it', () => {
    expect(resumed([]).sections).toEqual([filterSection('F1', fresh('A', 'F1'))]);
  });

  it('DL-008-17: composing while paused is what holds newly collected data back', () => {
    const paused = compose({ enabled: BOTH_OFF, filters: [filter('F1', { matching: ['A'] })] });
    expect(paused.sections).toEqual([]);

    const next = compose({
      previousDigestAt: UP_TO,
      notBefore: UP_TO,
      upTo: at(12),
      filters: paused.nextFilterStates.map((state) => ({
        ...state,
        matching: ['A', 'B'],
        enabledAt: LONG_AGO,
      })),
    });
    expect(next.sections).toEqual([filterSection('F1', fresh('B', 'F1'))]);
  });
});

// BR-008-24, AC-44: a kind turned off and on again since the last settled digest. The window starts at
// PREVIOUS (12h); the kind is on again from 14h.
describe('composeDigest: a kind turned on again inside the window', () => {
  const NEW_ON_AT_14 = {
    savedFilterNewProperties: at(10, 14),
    followedPropertyChanges: null,
  };
  const CHANGES_ON_AT_14 = {
    savedFilterNewProperties: null,
    followedPropertyChanges: at(10, 14),
  };
  const F1_KNOWS = (...codes: string[]) => [{ filterId: 'F1', known: codes, following: codes }];

  it('BR-008-24: new properties: what was listed before is recorded, never told', () => {
    const result = compose({
      turnedOnAt: NEW_ON_AT_14,
      filters: [filter('F1', { matching: ['A', 'B', 'C'] })],
      changes: [listed('A', at(10, 13)), listed('B', at(10, 14)), listed('C', at(10, 15))],
    });
    expect(result.sections).toEqual([filterSection('F1', fresh('C', 'F1', at(10, 15)))]);
    expect(result.nextFilterStates).toEqual(F1_KNOWS('A', 'B', 'C'));
  });

  it('BR-008-24: new properties: a change that brought one in before is not told', () => {
    const result = compose({
      turnedOnAt: NEW_ON_AT_14,
      filters: [filter('F1', { matching: ['A'] })],
      changes: [drop('A', at(10, 13))],
    });
    expect(result.sections).toEqual([]);
    expect(result.nextFilterStates).toEqual(F1_KNOWS('A'));
  });

  it('BR-008-24: new properties on again leaves the followed changes their whole window', () => {
    const result = compose({
      turnedOnAt: NEW_ON_AT_14,
      favorites: [favorite('A')],
      filters: [following('F1', 'B')],
      changes: [drop('A'), drop('B')],
    });
    expect(result.sections).toEqual([
      followed(changed('A', [FAVORITE], DROPPED), changed('B', [filterReason('F1')], DROPPED)),
    ]);
  });

  it('BR-008-24: followed changes: only those since, for a favorite and for a filter', () => {
    const LATER = {
      type: 'PRICE_DROPPED',
      field: PRICE,
      oldValue: '90.00',
      newValue: '80.00',
      at: at(10, 15),
    };
    const result = compose({
      turnedOnAt: CHANGES_ON_AT_14,
      favorites: [favorite('A'), favorite('C')],
      filters: [following('F1', 'B')],
      changes: ['A', 'B']
        .flatMap((code) => [drop(code), drop(code, at(10, 15), '90.00', '80.00')])
        .concat(drop('C')),
    });
    expect(result.sections).toEqual([
      followed(changed('A', [FAVORITE], LATER), changed('B', [filterReason('F1')], LATER)),
    ]);
  });

  it('BR-008-24: followed changes on again leaves the new properties their whole window', () => {
    const result = compose({
      turnedOnAt: CHANGES_ON_AT_14,
      filters: [filter('F1', { matching: ['A', 'B'] })],
      changes: [listed('A'), drop('B')],
    });
    expect(result.sections).toEqual([
      filterSection(
        'F1',
        fresh('A', 'F1', at(10, 13)),
        changed('B', [filterReason('F1')], DROPPED),
      ),
    ]);
  });

  it('BR-008-24: turned on before the previous digest changes nothing', () => {
    const result = compose({
      turnedOnAt: { savedFilterNewProperties: at(9), followedPropertyChanges: at(9) },
      favorites: [favorite('A')],
      changes: [drop('A')],
    });
    expect(result.sections).toEqual([followed(changed('A', [FAVORITE], DROPPED))]);
  });
});

// BR-008-24: the digest of the previous day failed, so the window still starts at PREVIOUS (12h). The
// kind is then turned off (14h) and on again (15h): what was waiting from before the turn-off is
// dropped too, not only what happened while it was off.
describe('composeDigest: turning a kind off drops what was still waiting', () => {
  /** What the preference's history says of a kind turned off at 14h and on again at 15h. */
  const onAgain = (eventType: EventType) =>
    lastTurnedOnAt(eventOf(eventType) as NotificationEvent, 'EMAIL', [
      {
        eventType,
        channel: 'EMAIL',
        enabled: true,
        history: [
          { enabled: false, at: at(10, 14) },
          { enabled: true, at: at(10, 15) },
        ],
      },
    ]);

  it('BR-008-24: new properties: only what matched since it was turned on is told', () => {
    const result = compose({
      turnedOnAt: {
        savedFilterNewProperties: onAgain('SAVED_FILTER_NEW_PROPERTIES'),
        followedPropertyChanges: null,
      },
      filters: [filter('F1', { matching: ['LISTED', 'DROPPED', 'SINCE'] })],
      changes: [listed('LISTED'), drop('DROPPED'), listed('SINCE', at(10, 16))],
    });

    expect(result.sections).toEqual([filterSection('F1', fresh('SINCE', 'F1', at(10, 16)))]);
    expect(result.nextFilterStates).toEqual([
      {
        filterId: 'F1',
        known: ['LISTED', 'DROPPED', 'SINCE'],
        following: ['LISTED', 'DROPPED', 'SINCE'],
      },
    ]);
  });

  it('BR-008-24: followed changes: only those since it was turned on are told', () => {
    const result = compose({
      turnedOnAt: {
        savedFilterNewProperties: null,
        followedPropertyChanges: onAgain('FOLLOWED_PROPERTY_CHANGE'),
      },
      favorites: [favorite('A'), favorite('C')],
      filters: [following('F1', 'B')],
      changes: [drop('A'), drop('B'), drop('C'), drop('A', at(10, 16), '90.00', '80.00')],
    });

    const since = {
      type: 'PRICE_DROPPED',
      field: PRICE,
      oldValue: '90.00',
      newValue: '80.00',
      at: at(10, 16),
    };
    expect(result.sections).toEqual([followed(changed('A', [FAVORITE], since))]);
  });
});

// BR-008-24: nothing dates a first match by newly collected data or a price rise. If the digest that
// saw it while new properties were off is not sent, it must be recorded then.
describe('composeDigest: what to keep when the digest is not sent', () => {
  const input = (enabled: DigestInput['enabled']) =>
    compose({
      enabled,
      favorites: [favorite('FAV')],
      filters: [
        filter('F1', {
          known: ['OLD', 'LEFT'],
          following: ['OLD'],
          matching: ['OLD', 'DATA', 'LISTED', 'CHG'],
        }),
        following('F2', 'OLD'),
      ],
      changes: [drop('FAV'), listed('LISTED'), drop('CHG')],
    }).filterStatesIfNotSent;

  it('with new properties off, the first matches nothing dates, followed from now on', () => {
    // The dated ones stay out: the next digest tells them apart by their dates.
    expect(input(NEW_OFF)).toEqual([
      { filterId: 'F1', known: ['OLD', 'LEFT', 'DATA'], following: ['OLD', 'DATA'] },
    ]);
  });

  it.each([[BOTH_ON], [CHANGES_OFF]])('with new properties on (%o), nothing', (enabled) => {
    expect(input(enabled)).toEqual([]);
  });
});
