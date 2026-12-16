// SPEC-008 BR-008-18, BR-008-19, BR-008-24: what a property's change entries (SPEC-004 BR-004-25)
// amount to over ONE window, (since, upTo]. Pure (AR-05): the entries and the window go in.
//
// The digest tells the NET change, not the raw entries: what undid itself inside the window (a price
// drop a later rise took back, financing started and stopped, a property that left and came back) is
// no news, and several changes of one kind are one, from the oldest old value to the newest new one.
import type { ChangeType, ChangeValue } from '../../auctions/domain/change-types.js';
import { Decimal } from '../../common/money/money.js';

/** What the rules read of a change entry (a `PropertyChangeRecord` is one). */
export interface DigestChangeEntry {
  propertyCode: string;
  type: ChangeType;
  /** The tracked field the entry is about. */
  field: string;
  /** Money is a decimal string (AR-17). */
  oldValue: ChangeValue;
  newValue: ChangeValue;
  createdAt: Date;
}

/** The changes a digest can tell (BR-008-18), in the order an item lists them. */
export const REPORTED_CHANGE_TYPES = [
  'BECAME_UNAVAILABLE',
  'RETURNED',
  'PRICE_DROPPED',
  'STARTED_FINANCING',
  'STARTED_FGTS',
  'MODALITY_OR_ROUND_CHANGED',
  'NEW_DATE',
] as const;
export type ReportedChangeType = (typeof REPORTED_CHANGE_TYPES)[number];

/** One change as the digest tells it. */
export interface DigestChange {
  type: ReportedChangeType;
  /** The tracked field of the newest netted entry: what `oldValue` and `newValue` are values of. */
  field: string;
  oldValue: ChangeValue;
  newValue: ChangeValue;
  /** When the newest entry behind it was recorded. */
  at: Date;
}

export interface NetChanges {
  changes: DigestChange[];
  /** The newest NEW or RETURNED entry of the window: Caixa (re)listed it; null when it did not. */
  appearedAt: Date | null;
  /** Set when the net change is "left Caixa's list": the instant it did. */
  removedAt: Date | null;
}

/** `since` is exclusive (told last time), `upTo` inclusive. */
export interface ChangeWindow {
  since: Date;
  upTo: Date;
}

const APPEARED: ReadonlySet<ChangeType> = new Set<ChangeType>(['NEW', 'RETURNED']);

function change(
  type: ReportedChangeType,
  first: DigestChangeEntry,
  last: DigestChangeEntry,
): DigestChange {
  const { field, createdAt } = last;
  return { type, field, oldValue: first.oldValue, newValue: last.newValue, at: createdAt };
}

/** The oldest and newest of the entries of these types, or null when there is none. */
function ends(
  entries: readonly DigestChangeEntry[],
  ...types: ChangeType[]
): { first: DigestChangeEntry; last: DigestChangeEntry } | null {
  const found = entries.filter((entry) => types.includes(entry.type));
  const first = found[0];
  const last = found[found.length - 1];
  return first && last ? { first, last } : null;
}

/** AR-17: lower only when the price at the end is below the price at the start, as decimals. */
function priceDrop(entries: readonly DigestChangeEntry[]): DigestChange | null {
  const prices = ends(entries, 'PRICE_DROPPED', 'PRICE_RAISED');
  if (!prices) return null;
  const { first, last } = prices;
  if (typeof first.oldValue !== 'string' || typeof last.newValue !== 'string') return null;
  return new Decimal(last.newValue).lt(new Decimal(first.oldValue))
    ? change('PRICE_DROPPED', first, last)
    : null;
}

/** A payment method that was not accepted at the start of the window and is at its end. */
function gained(
  entries: readonly DigestChangeEntry[],
  started: 'STARTED_FINANCING' | 'STARTED_FGTS',
  stopped: ChangeType,
): DigestChange | null {
  const flips = ends(entries, started, stopped);
  return flips && flips.first.type === started && flips.last.type === started
    ? change(started, flips.first, flips.last)
    : null;
}

/**
 * The type's net change: each field is netted on its own (a modality and a round label are not one
 * value), a field back where it started says nothing, and of those that differ the newest gives the
 * values.
 */
function netOfFields(
  entries: readonly DigestChangeEntry[],
  type: 'MODALITY_OR_ROUND_CHANGED' | 'NEW_DATE',
): DigestChange | null {
  const fields = new Map<string, { first: DigestChangeEntry; last: DigestChangeEntry }>();
  for (const entry of entries) {
    if (entry.type !== type) continue;
    fields.set(entry.field, { first: fields.get(entry.field)?.first ?? entry, last: entry });
  }
  let newest: DigestChange | null = null;
  for (const { first, last } of fields.values()) {
    if (first.oldValue === last.newValue) continue;
    if (newest === null || last.createdAt >= newest.at) newest = change(type, first, last);
  }
  return newest;
}

/**
 * BR-008-18: the net changes of one property's entries over `window`.
 *
 *  - left Caixa's list (listed at the start, not at the end): that only; the rest is moot;
 *  - back on it (not at the start, listed at the end): RETURNED, with what else changed;
 *  - left and came back inside the window: no availability change, the rest stands;
 *  - came (back) and left again inside it: nothing;
 *  - price: a drop only when the price ends below where it started;
 *  - financing and FGTS: only when not accepted at the start and accepted at the end.
 */
export function netChanges(
  entries: readonly DigestChangeEntry[],
  { since, upTo }: ChangeWindow,
): NetChanges {
  // A stable sort: entries of one instant keep the order they were read in.
  const inWindow = entries
    .filter((entry) => entry.createdAt > since && entry.createdAt <= upTo)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  const appearances = inWindow.filter((entry) => APPEARED.has(entry.type));
  const appearedAt = appearances[appearances.length - 1]?.createdAt ?? null;
  const presence = ends(inWindow, 'NEW', 'RETURNED', 'BECAME_UNAVAILABLE');

  if (presence?.last.type === 'BECAME_UNAVAILABLE') {
    // Listed at the start only if the first thing that happened to it was leaving.
    const wasListed = presence.first.type === 'BECAME_UNAVAILABLE';
    return {
      changes: wasListed ? [change('BECAME_UNAVAILABLE', presence.last, presence.last)] : [],
      appearedAt,
      removedAt: wasListed ? presence.last.createdAt : null,
    };
  }

  const changes = [
    presence?.first.type === 'RETURNED' ? change('RETURNED', presence.first, presence.last) : null,
    priceDrop(inWindow),
    gained(inWindow, 'STARTED_FINANCING', 'STOPPED_FINANCING'),
    gained(inWindow, 'STARTED_FGTS', 'STOPPED_FGTS'),
    netOfFields(inWindow, 'MODALITY_OR_ROUND_CHANGED'),
    netOfFields(inWindow, 'NEW_DATE'),
  ].filter((found) => found !== null);
  return { changes, appearedAt, removedAt: null };
}
