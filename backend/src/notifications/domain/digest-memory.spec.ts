// SPEC-008 BR-008-16, BR-008-17 (#8): what a filter remembers between digests. It follows what it
// knows minus what it stopped following; a property gone from the list for 6 months is forgotten
// (owner, 2026-12-22).
import { describe, expect, it } from 'vitest';
import {
  DIGEST_FORGET_AFTER_MONTHS,
  followedCodes,
  forgottenBefore,
  isForgettable,
  nextMemory,
  sameCodes,
  recordMissed,
} from './digest-memory.js';

const iso = (text: string) => new Date(text);
const UP_TO = iso('2099-09-15T09:40:00.000Z');

describe('the 6-month rule', () => {
  it('counts 6 calendar months back from the end of the window', () => {
    expect(DIGEST_FORGET_AFTER_MONTHS).toBe(6);
    expect(forgottenBefore(UP_TO)).toEqual(iso('2099-03-15T09:40:00.000Z'));
    // The end of a shorter month, not a day that rolls over.
    expect(forgottenBefore(iso('2099-08-31T12:00:00.000Z'))).toEqual(
      iso('2099-02-28T12:00:00.000Z'),
    );
  });

  const cutoff = iso('2099-03-15T09:40:00.000Z');

  it.each([
    ['unavailable, last listed more than 6 months before', false, new Date(+cutoff - 1), true],
    ['unavailable, last listed exactly 6 months before', false, cutoff, false],
    ['unavailable, listed since', false, new Date(+cutoff + 1), false],
    ['available', true, iso('2000-01-01T00:00:00.000Z'), false],
    ['with no record of when it was listed (kept)', false, undefined, false],
    ['with a null record of when it was listed', false, null, false],
  ])('a property %s: forgotten %s', (_what, available, listSeenAt, forgotten) => {
    expect(isForgettable({ available, listSeenAt }, UP_TO)).toBe(forgotten);
  });
});

describe('BR-008-17: what a filter follows', () => {
  it('follows all it knows when it never stopped following any', () => {
    expect(followedCodes(['A', 'B'], undefined)).toEqual(['A', 'B']);
  });

  it('leaves out what it stopped following', () => {
    expect(followedCodes(['A', 'B', 'C'], ['B', 'Z'])).toEqual(['A', 'C']);
  });
});

describe('what a filter keeps after a composition', () => {
  it('keeps what it knows, and what of it is no longer followed', () => {
    expect(nextMemory({ known: ['A', 'B', 'C'], following: ['C', 'A'] }, new Set())).toEqual({
      knownCodes: ['A', 'B', 'C'],
      unfollowedCodes: ['B'],
    });
  });

  it('forgets the forgotten from both', () => {
    expect(nextMemory({ known: ['A', 'B', 'C'], following: ['A'] }, new Set(['B']))).toEqual({
      knownCodes: ['A', 'C'],
      unfollowedCodes: ['C'],
    });
  });

  it('compares two lists as sets, so an unchanged filter is not written again', () => {
    expect(sameCodes(['A', 'B'], ['B', 'A'])).toBe(true);
    expect(sameCodes([], [])).toBe(true);
    expect(sameCodes(['A', 'B'], ['A', 'C'])).toBe(false);
    expect(sameCodes(['A'], ['A', 'B'])).toBe(false);
  });
});

describe('a filter the first run missed is recorded when next composed', () => {
  it('what matches counts as known and followed, but for what has happened since', () => {
    const recorded = recordMissed(
      { known: ['A', 'GONE'], following: ['A'], matching: ['A', 'B', 'NEW'] },
      new Set(['NEW', 'A']),
    );

    // A was known already; B has nothing to date it; NEW is left to be told.
    expect(recorded).toEqual({ known: ['A', 'GONE', 'B'], following: ['A', 'B'] });
  });

  it('BR-008-17: a followed property that just left stays followed, so its departure is told', () => {
    const recorded = recordMissed(
      { known: ['A', 'B'], following: ['A', 'B'], matching: ['A'] },
      new Set(['B']),
    );

    expect(recorded).toEqual({ known: ['A', 'B'], following: ['A', 'B'] });
  });

  it('BR-008-17: a followed property that no longer matches and has no news is let go', () => {
    const recorded = recordMissed(
      { known: ['A', 'B'], following: ['A', 'B'], matching: ['A'] },
      new Set(),
    );

    expect(recorded.following).toEqual(['A']);
  });
});
