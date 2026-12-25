// SPEC-008 BR-008-16, BR-008-17 (#8): what a saved filter remembers between digests. It follows what
// it knows minus what it stopped following, so the second list is not stored twice; a property gone
// from Caixa's list for long is forgotten (owner, 2026-12-22). Pure (AR-05).
import { subMonths } from 'date-fns';
import { inBrasilia } from '../../common/clock/brasilia-time.js';

/** Months since a property was last listed after which an unavailable one is forgotten. */
export const DIGEST_FORGET_AFTER_MONTHS = 6;

/** A property last listed before this instant is forgotten, if it is still unavailable. */
export function forgottenBefore(upTo: Date): Date {
  return new Date(subMonths(upTo, DIGEST_FORGET_AFTER_MONTHS, { in: inBrasilia }).getTime());
}

/** What the rule reads of a property. */
export interface ListingFacts {
  available: boolean;
  /** When an applied list last had it; absent on properties older than the record. */
  listSeenAt?: Date | null;
}

/**
 * Unavailable and last listed more than 6 months before `upTo`; one with no record of when it was
 * listed is kept. Only specs call it: it is kept to state the rule as a function and test its edges.
 * The job applies the same rule as a query (`AuctionsService.findCodesGoneSinceByJob`).
 */
export function isForgettable({ available, listSeenAt }: ListingFacts, upTo: Date): boolean {
  return !available && !!listSeenAt && listSeenAt < forgottenBefore(upTo);
}

/** BR-008-17: the codes followed: all the filter knows, but those it stopped following. */
export function followedCodes(
  known: readonly string[],
  unfollowed: readonly string[] | undefined,
): string[] {
  const left = new Set(unfollowed);
  return known.filter((code) => !left.has(code));
}

/** What is stored for a filter. */
export interface FilterMemory {
  knownCodes: string[];
  unfollowedCodes: string[];
}

/** The memory after a composition (`Digest.nextFilterStates`), without the forgotten codes. */
export function nextMemory(
  { known, following }: { known: readonly string[]; following: readonly string[] },
  forgotten: ReadonlySet<string>,
): FilterMemory {
  const followed = new Set(following);
  const knownCodes = known.filter((code) => !forgotten.has(code));
  return { knownCodes, unfollowedCodes: knownCodes.filter((code) => !followed.has(code)) };
}

/** Whether two lists hold the same codes (each code once), in any order. */
export function sameCodes(first: readonly string[], second: readonly string[]): boolean {
  if (first.length !== second.length) return false;
  const codes = new Set(first);
  return second.every((code) => codes.has(code));
}

/**
 * A filter the latest first run missed (`missedByFirstRun`), recorded when next composed: what it
 * matches counts as known and is followed, as after a first run, so none of it is told as new, but
 * for the codes in `happenedSince`, which have a change entry after that run started. A property
 * already followed that has such an entry stays followed, whether it still matches or not, so that
 * its departure is told (BR-008-17).
 */
export function recordMissed(
  {
    known,
    following,
    matching,
  }: { known: readonly string[]; following: readonly string[]; matching: readonly string[] },
  happenedSince: ReadonlySet<string>,
): { known: string[]; following: string[] } {
  const recorded = new Set([...known, ...matching.filter((code) => !happenedSince.has(code))]);
  const followed = new Set([
    ...matching.filter((code) => recorded.has(code)),
    ...following.filter((code) => happenedSince.has(code)),
  ]);
  return { known: [...recorded], following: [...followed] };
}
