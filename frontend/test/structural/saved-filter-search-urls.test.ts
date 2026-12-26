// @vitest-environment node
// SPEC-008 part L (boards E4 and E4c, choice 16): the digest e-mail's "Ver todos" of a filter opens
// what "Ver imóveis" opens. The server's rule
// (backend/src/saved-filters/domain/saved-filter-search-url.ts) and `searchHrefFromFilterData` read
// one table of cases, so a change to either fails until both say the same.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { searchHrefFromFilterData } from '@/app/components/search/saved-filter-search';

interface Case {
  case: string;
  filter: Parameters<typeof searchHrefFromFilterData>[0];
  path: string;
}

const CASES = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../../backend/test/fixtures/saved-filter-search-urls.json', import.meta.url),
    ),
    'utf8',
  ),
) as Case[];

describe('the search addresses the digest e-mail shares with the site', () => {
  it.each(CASES)('$case', ({ filter, path }) => {
    expect(searchHrefFromFilterData(filter)).toBe(path);
  });
});
