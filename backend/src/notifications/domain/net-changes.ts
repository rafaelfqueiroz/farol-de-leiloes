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

/** BR-008-24: a time a kind of notice was off, both ends included. */
export interface Pause {
  readonly from: Date;
  readonly to: Date;
}

/** `since` is exclusive (told last time), `upTo` inclusive. */
export interface ChangeWindow {
  since: Date;
  upTo: Date;
  /** What happened in one of these is not told. */
  pauses?: readonly Pause[];
}

const DATING: ReadonlySet<ChangeType> = new Set<ChangeType>(['NEW', ...REPORTED_CHANGE_TYPES]);

/** Whether the digest can date a match by the entry: a (re)listing or a change it can tell. */
export function isDating(entry: DigestChangeEntry): boolean {
  return DATING.has(entry.type);
}

export function isPaused(at: Date, pauses: readonly Pause[]): boolean {
  return pauses.some(({ from, to }) => at >= from && at <= to);
}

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

/** AR-17: whether the price `to` is below `from`, as decimals. */
function isLower(to: ChangeValue | undefined, from: ChangeValue): boolean {
  if (typeof from !== 'string' || typeof to !== 'string') return false;
  return new Decimal(to).lt(new Decimal(from));
}

/**
 * Lower only when the price at the end is below the price at the start. `all`: the paused entries
 * too, which may have taken the drop back.
 */
function priceDrop(
  told: readonly DigestChangeEntry[],
  all: readonly DigestChangeEntry[],
): DigestChange | null {
  const prices = ends(told, 'PRICE_DROPPED', 'PRICE_RAISED');
  if (!prices) return null;
  const { first, last } = prices;
  const standing = ends(all, 'PRICE_DROPPED', 'PRICE_RAISED')?.last.newValue;
  return isLower(last.newValue, first.oldValue) && isLower(standing, first.oldValue)
    ? change('PRICE_DROPPED', first, last)
    : null;
}

/**
 * A payment method that was not accepted at the start of the window and is at its end, the paused
 * entries (`all`) included.
 */
function gained(
  told: readonly DigestChangeEntry[],
  all: readonly DigestChangeEntry[],
  started: 'STARTED_FINANCING' | 'STARTED_FGTS',
  stopped: ChangeType,
): DigestChange | null {
  const flips = ends(told, started, stopped);
  return flips?.first.type === started &&
    flips.last.type === started &&
    ends(all, started, stopped)?.last.type === started
    ? change(started, flips.first, flips.last)
    : null;
}

/**
 * The type's net change: each field is netted on its own (a modality and a round label are not one
 * value), a field back where it started (in a pause too: `all`) says nothing, and of those that
 * differ the newest gives the values.
 */
function netOfFields(
  told: readonly DigestChangeEntry[],
  all: readonly DigestChangeEntry[],
  type: 'MODALITY_OR_ROUND_CHANGED' | 'NEW_DATE',
): DigestChange | null {
  const fields = new Map<string, { first: DigestChangeEntry; last: DigestChangeEntry }>();
  const standing = new Map<string, ChangeValue>();
  for (const entry of all) if (entry.type === type) standing.set(entry.field, entry.newValue);
  for (const entry of told) {
    if (entry.type !== type) continue;
    fields.set(entry.field, { first: fields.get(entry.field)?.first ?? entry, last: entry });
  }
  let newest: DigestChange | null = null;
  for (const { first, last } of fields.values()) {
    if (first.oldValue === last.newValue || first.oldValue === standing.get(first.field)) continue;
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
 *
 * BR-008-24: an entry inside a pause is never told. It still counts for what stands at the end: a
 * change made before a pause and undone in it is no news, nor is any change of a property that left
 * in a pause and is still gone.
 */
export function netChanges(
  entries: readonly DigestChangeEntry[],
  { since, upTo, pauses = [] }: ChangeWindow,
): NetChanges {
  // A stable sort: entries of one instant keep the order they were read in.
  const inWindow = entries
    .filter((entry) => entry.createdAt > since && entry.createdAt <= upTo)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  const told = inWindow.filter((entry) => !isPaused(entry.createdAt, pauses));
  const appeared = ends(told, 'NEW', 'RETURNED');
  const appearedAt = appeared?.last.createdAt ?? null;
  const presence = ends(told, 'NEW', 'RETURNED', 'BECAME_UNAVAILABLE');
  const standing = ends(inWindow, 'NEW', 'RETURNED', 'BECAME_UNAVAILABLE')?.last;

  if (standing?.type === 'BECAME_UNAVAILABLE') {
    // Listed at the start only if the first thing that happened to it was leaving.
    const wasListed = presence?.last === standing && presence.first.type === 'BECAME_UNAVAILABLE';
    return {
      changes: wasListed ? [change('BECAME_UNAVAILABLE', standing, standing)] : [],
      appearedAt,
      removedAt: wasListed ? standing.createdAt : null,
    };
  }

  const changes = [
    appeared?.first.type === 'RETURNED' && appeared.first === presence?.first
      ? change('RETURNED', appeared.first, appeared.last)
      : null,
    priceDrop(told, inWindow),
    gained(told, inWindow, 'STARTED_FINANCING', 'STOPPED_FINANCING'),
    gained(told, inWindow, 'STARTED_FGTS', 'STOPPED_FGTS'),
    netOfFields(told, inWindow, 'MODALITY_OR_ROUND_CHANGED'),
    netOfFields(told, inWindow, 'NEW_DATE'),
  ].filter((found) => found !== null);
  return { changes, appearedAt, removedAt: null };
}
