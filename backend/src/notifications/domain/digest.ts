// SPEC-008 BR-008-15..19, BR-008-24, BR-008-26, BR-008-27, DL-008-17..20 (#8): what ONE account's
// daily digest holds. Pure (AR-05): the account's follows, the change
// entries and the instants go in; sections and the state to keep for next time come out. It knows
// nothing of e-mail: no text, no template, no provider, no filter name.
//
// Every follow (a favorite, a filter with alerts on) has its own window, (since, upTo], where `since`
// is the latest of: the previous digest, the moment the follow began, `notBefore`, and the moment
// what it tells (new properties or followed changes) was last turned on again. The result
// holds the next state whether or not anything is sent, so an account that may not be written to
// (DL-008-17, BR-008-24: paused, or an event type turned off) still moves on and gets only what
// happens from then on.
import { isActive } from '../../auctions/domain/active.js';
import type { Round } from '../../auctions/domain/rounds.js';
import {
  type DigestChange,
  type DigestChangeEntry,
  netChanges,
  type NetChanges,
  REPORTED_CHANGE_TYPES,
} from './net-changes.js';

export interface DigestFavorite {
  code: string;
  addedAt: Date;
}

/** A saved filter with alerts on. The lists are property codes. */
export interface DigestAlertFilter {
  filterId: string;
  /** BR-008-15, BR-008-16: already reported or baselined; never new again for this filter. */
  known: readonly string[];
  /**
   * BR-008-17: matching as of the previous digest, so followed now. Before a filter's first digest
   * it must be its baseline: the `knownCodes` recorded when the alerts were turned on (BR-008-15).
   */
  following: readonly string[];
  /** Active and matching now. */
  matching: readonly string[];
  /** When its alerts were last turned on. */
  enabledAt: Date;
}

/** What the rules read of a property (an `Auction` is one). */
export interface DigestPropertyFacts {
  rounds: readonly Pick<Round, 'date'>[];
}

/**
 * BR-008-02, BR-008-06: the two event types of the preferences page, each turned on or off on its
 * own. A filter's first match (new or changed) is `savedFilterNewProperties` (the event
 * SAVED_FILTER_NEW_PROPERTIES); a change of a followed property (favorites and a filter's
 * `following`) is `followedPropertyChanges` (FOLLOWED_PROPERTY_CHANGE).
 */
export interface DigestEnabled {
  savedFilterNewProperties: boolean;
  followedPropertyChanges: boolean;
}

export interface DigestInput {
  favorites: readonly DigestFavorite[];
  filters: readonly DigestAlertFilter[];
  /**
   * Every entry (the history-only ones too, they net changes out) of the followed and matching codes.
   * One after `upTo` is told by a later digest; here it only keeps its property followed.
   */
  changes: readonly DigestChangeEntry[];
  /** By property code. */
  properties: ReadonlyMap<string, DigestPropertyFacts>;
  /**
   * BR-008-24: the cut-off (`upTo`) of the account's last composition, whether or not anything was
   * sent; null: there was none.
   */
  previousDigestAt: Date | null;
  /**
   * DL-008-17, BR-008-24: a resumed account is told nothing from at or before this instant. It
   * covers only what has a date: a change entry, and a filter's first match explained by a
   * (re)listing or a reported change. Newly collected data has no date (nor does the digest date a
   * price rise into a filter's range), so this alone does not hold it back: the job MUST compose
   * and persist the state for a paused account on every run (see `Digest.nextFilterStates`).
   */
  notBefore?: Date | null;
  /**
   * BR-008-24: when each kind was last turned on again; null or absent: never turned off. The previous
   * digest may be older than the pause (a digest that failed keeps its window), so nothing of a kind
   * from at or before its instant is told. Like `notBefore`, it covers only what has a date; the rest
   * is `Digest.filterStatesIfNotSent`.
   */
  turnedOnAt?: Readonly<Record<keyof DigestEnabled, Date | null>>;
  upTo: Date;
  /** BR-008-27: the most items a section shows. */
  sectionLimit: number;
  /** What is told. It never changes `nextFilterStates`: what is off now is not told later. */
  enabled: DigestEnabled;
}

/** BR-008-12, BR-008-19: a way the user follows the property. */
export type DigestReason = { kind: 'FAVORITE' } | { kind: 'FILTER'; filterId: string };

export interface DigestItem {
  code: string;
  /** NEW: first match of a filter; CHANGED: `changes` says what happened. */
  kind: 'NEW' | 'CHANGED';
  changes: DigestChange[];
  reasons: DigestReason[];
  /** The newest change; for a NEW item, when Caixa (re)listed it, else null. Orders the section. */
  changedAt: Date | null;
}

/** BR-008-27: `items` are the first `sectionLimit` of the `total` the section has. */
export type DigestSection = (
  { kind: 'FILTER'; filterId: string } | { kind: 'FOLLOWED_CHANGES' }
) & { items: DigestItem[]; total: number };

/** What a filter keeps for the next digest. */
export interface DigestFilterState {
  filterId: string;
  known: string[];
  following: string[];
}

export interface Digest {
  /** Filter sections in the filters' order, then the followed changes; empty ones are left out. */
  sections: DigestSection[];
  /**
   * The job MUST persist this, with `upTo`, after every composition, also when nothing is sent, and
   * MUST compose for a paused account on every run: that is how what starts matching during the
   * pause is recorded as known without being told (DL-008-17).
   */
  nextFilterStates: DigestFilterState[];
  /**
   * BR-008-24: what the job MUST persist when the message could not be sent and its window is kept.
   * With new properties off, a first match that nothing dates can only be told apart from a later one
   * by recording it now. Only the filters with such a match; none while new properties are on.
   */
  filterStatesIfNotSent: DigestFilterState[];
}

/** One way a property is followed, with what its own window has to tell. */
interface Follow {
  reason: DigestReason;
  since: Date;
  changes: DigestChange[];
  /** Set when the way is a filter's first match of it (a CHANGED one). */
  firstMatch: string | null;
}

function latest(first: Date, ...others: (Date | null | undefined)[]): Date {
  return others.reduce<Date>((found, other) => (other && other > found ? other : found), first);
}

/**
 * BR-008-17, DL-008-18: the property had no future or undated round left when Caixa removed it. A
 * property with no facts, or no round collected, was not over (BR-004-16).
 */
function overWhenRemoved(facts: DigestPropertyFacts | undefined, removedAt: Date): boolean {
  return facts !== undefined && !isActive({ available: true, rounds: facts.rounds }, removedAt);
}

/** Something the digest can date happened in the window: a (re)listing or a reported change. */
function isDated({ appearedAt, changes }: NetChanges): boolean {
  return appearedAt !== null || changes.length > 0;
}

/** Adds `value` to the list kept under `key`. */
function append<T>(lists: Map<string, T[]>, key: string, value: T): void {
  const list = lists.get(key);
  if (list) list.push(value);
  else lists.set(key, [value]);
}

/** BR-008-19: each type from the widest window that has it. */
function mergeChanges(follows: readonly Follow[]): DigestChange[] {
  const widest = [...follows].sort((a, b) => a.since.getTime() - b.since.getTime());
  const all = widest.flatMap((follow) => follow.changes);
  return REPORTED_CHANGE_TYPES.flatMap((type) => {
    const found = all.find((candidate) => candidate.type === type);
    return found ? [found] : [];
  });
}

/** BR-008-27: newest change first (a NEW item with no instant last), then the property code. */
function byNewestThenCode(a: DigestItem, b: DigestItem): number {
  const newest = (b.changedAt?.getTime() ?? 0) - (a.changedAt?.getTime() ?? 0);
  if (newest !== 0) return newest;
  // Codes are unique within a section.
  return a.code < b.code ? -1 : 1;
}

function capped(items: DigestItem[], sectionLimit: number) {
  return { items: [...items].sort(byNewestThenCode).slice(0, sectionLimit), total: items.length };
}

/** BR-008-19: the changes of a followed or newly matched property, one item each. */
export function composeDigest(input: DigestInput): Digest {
  const entries = new Map<string, DigestChangeEntry[]>();
  for (const entry of input.changes) append(entries, entry.propertyCode, entry);
  const sinceOf = (startedAt: Date, kind: keyof DigestEnabled) =>
    latest(startedAt, input.previousDigestAt, input.notBefore, input.turnedOnAt?.[kind]);
  const netOf = (code: string, since: Date): NetChanges =>
    netChanges(entries.get(code) ?? [], { since, upTo: input.upTo });

  const { savedFilterNewProperties, followedPropertyChanges } = input.enabled;
  const follows = new Map<string, Follow[]>();
  const returnedFavorites = new Set<string>();
  for (const { code, addedAt } of input.favorites) {
    const since = sinceOf(addedAt, 'followedPropertyChanges');
    const { changes } = netOf(code, since);
    if (changes.some((found) => found.type === 'RETURNED')) returnedFavorites.add(code);
    append(follows, code, { reason: { kind: 'FAVORITE' }, since, changes, firstMatch: null });
  }

  const newByFilter: { filterId: string; news: DigestItem[] }[] = [];
  const nextFilterStates: DigestFilterState[] = [];
  const filterStatesIfNotSent: DigestFilterState[] = [];
  for (const filter of input.filters) {
    const { filterId } = filter;
    const reason: DigestReason = { kind: 'FILTER', filterId };
    const newSince = sinceOf(filter.enabledAt, 'savedFilterNewProperties');
    const changedSince = sinceOf(filter.enabledAt, 'followedPropertyChanges');
    // The window as it would be with no pause.
    const unpausedSince = latest(filter.enabledAt, input.previousDigestAt);
    const known = new Set(filter.known);
    const matching = new Set(filter.matching);
    const news: DigestItem[] = [];
    newByFilter.push({ filterId, news });

    // BR-008-16: the first match, once. CHANGED when a change of the window explains it; NEW when
    // Caixa (re)listed it, and for any other reason (newly collected data; DL-008-19: a price rise
    // into the range).
    const firstMatches = new Set([...matching].filter((code) => !known.has(code)));
    const undated: string[] = [];
    for (const code of firstMatches) {
      const net = netOf(code, newSince);
      // DL-008-17: something dated in the pause brought it in: recorded, never told.
      const dated = isDated(netOf(code, unpausedSince));
      if (!dated) undated.push(code);
      if (!isDated(net) && dated) continue;
      // A matching property is listed, so a RETURNED one has `appearedAt`: NEW (BR-008-16).
      if (net.appearedAt === null && net.changes.length > 0) {
        append(follows, code, {
          reason,
          since: newSince,
          changes: net.changes,
          firstMatch: filterId,
        });
      } else if (followedPropertyChanges && returnedFavorites.has(code)) {
        // BR-008-19: the favorite's "returned" item names this filter too, once.
        append(follows, code, { reason, since: newSince, changes: [], firstMatch: filterId });
      } else {
        news.push({
          code,
          kind: 'NEW',
          changes: [],
          reasons: [reason],
          changedAt: net.appearedAt,
        });
      }
    }

    // BR-008-17: what matched at the previous digest, whether it still does or not.
    for (const code of new Set(filter.following)) {
      if (firstMatches.has(code)) continue;
      const net = netOf(code, changedSince);
      if (net.removedAt && overWhenRemoved(input.properties.get(code), net.removedAt)) continue;
      // BR-008-18, DL-008-20: "returned" is for favorites only.
      const changes = net.changes.filter((found) => found.type !== 'RETURNED');
      append(follows, code, { reason, since: changedSince, changes, firstMatch: null });
    }

    // BR-008-17: `matching` is as of now, the window ends at `upTo`: a followed property that a
    // later import took out has not been told yet, so it stays followed.
    const changedLater = filter.following.filter((code) =>
      entries.get(code)?.some((entry) => entry.createdAt > input.upTo),
    );
    nextFilterStates.push({
      filterId,
      known: [...new Set([...known, ...matching])],
      following: [...new Set([...matching, ...changedLater])],
    });
    if (!savedFilterNewProperties && undated.length > 0) {
      filterStatesIfNotSent.push({
        filterId,
        known: [...known, ...undated],
        following: [...filter.following, ...undated],
      });
    }
  }

  // BR-008-19: one item per property, naming every way it is followed. Followed only through one
  // filter's first match, it stays in that filter's section; otherwise it is a followed change.
  // BR-008-06: a way whose event type is off is left out. With followed changes off there is no
  // section to merge into, so the item goes once to the first filter that first matches it.
  const firstMatched = new Map<string, DigestItem[]>();
  const followedItems: DigestItem[] = [];
  for (const [code, all] of follows) {
    const ways = all.filter((way) =>
      way.firstMatch === null ? followedPropertyChanges : savedFilterNewProperties,
    );
    const changes = mergeChanges(ways);
    if (changes.length === 0) continue;
    const item: DigestItem = {
      code,
      kind: 'CHANGED',
      changes,
      reasons: ways.map((way) => way.reason),
      changedAt: latest(...(changes.map((found) => found.at) as [Date, ...Date[]])),
    };
    const filterSectionId =
      ways.length === 1 || !followedPropertyChanges ? ways[0]?.firstMatch : null;
    if (filterSectionId) append(firstMatched, filterSectionId, item);
    else followedItems.push(item);
  }

  const sections: DigestSection[] = [
    ...newByFilter.map(({ filterId, news }): DigestSection => {
      const items = [
        ...(savedFilterNewProperties ? news : []),
        ...(firstMatched.get(filterId) ?? []),
      ];
      return { kind: 'FILTER', filterId, ...capped(items, input.sectionLimit) };
    }),
    { kind: 'FOLLOWED_CHANGES', ...capped(followedItems, input.sectionLimit) },
  ];

  return {
    sections: sections.filter((section) => section.total > 0),
    nextFilterStates,
    filterStatesIfNotSent,
  };
}
