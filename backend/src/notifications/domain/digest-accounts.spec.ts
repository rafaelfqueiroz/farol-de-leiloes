// SPEC-008 BR-008-23 (#8): the accounts with favorites or alert filters, paged once each, from the
// two readers' own pages (by account id).
import { describe, expect, it } from 'vitest';
import { mergeAccountPages } from './digest-accounts.js';

const page = (accountIds: string[], next: string | null = null) => ({ accountIds, next });

describe('one page of the accounts of both readers', () => {
  it('names each account once, by id', () => {
    expect(mergeAccountPages(page(['a', 'c']), page(['b', 'c']), 50)).toEqual(
      page(['a', 'b', 'c']),
    );
  });

  it('is empty when neither has any', () => {
    expect(mergeAccountPages(page([]), page([]), 50)).toEqual(page([]));
  });

  it('cuts at the limit and goes on from the last one kept', () => {
    expect(mergeAccountPages(page(['a', 'c']), page(['b', 'd']), 2)).toEqual(page(['a', 'b'], 'b'));
  });

  it.each([
    ['the first', page(['a', 'b'], 'b'), page(['a'])],
    ['the second', page(['a']), page(['a', 'b'], 'b')],
  ])('goes on while %s reader has more', (_which, first, second) => {
    expect(mergeAccountPages(first, second, 2)).toEqual(page(['a', 'b'], 'b'));
  });

  it('stops when both ended, even with a full page', () => {
    expect(mergeAccountPages(page(['a', 'b']), page(['a']), 2)).toEqual(page(['a', 'b']));
  });

  it('goes on after a short page when a reader still has more', () => {
    // Cannot happen with readers that answer `next` only for a full page; never loses anyone.
    expect(mergeAccountPages(page(['a'], 'a'), page([]), 2)).toEqual(page(['a'], 'a'));
  });
});
