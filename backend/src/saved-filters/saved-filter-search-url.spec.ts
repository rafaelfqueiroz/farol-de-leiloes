// SPEC-008 part L (boards E4 and E4c, choice 16): the digest's "Ver todos" of a filter opens the
// search the site's "Ver imóveis" opens. The cases are one table, read by this spec and by the
// frontend's spec of `searchHrefFromFilterData`
// (frontend/test/structural/saved-filter-search-urls.test.ts), so the two cannot drift apart.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type SearchedFilter, savedFilterSearchPath } from './domain/saved-filter-search-url.js';
import { FilterDataResponseDto } from './dto/filter-data.dto.js';

interface Case {
  case: string;
  filter: SearchedFilter;
  path: string;
}

const CASES = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '../../test/fixtures/saved-filter-search-urls.json'),
    'utf8',
  ),
) as Case[];

describe('savedFilterSearchPath', () => {
  it.each(CASES)('$case', ({ filter, path }) => {
    expect(savedFilterSearchPath(filter)).toBe(path);
  });

  it('the "every field" case holds every field a saved filter is answered with', () => {
    const everyField = CASES.find((each) => each.case.startsWith('every field'));

    expect(Object.keys(everyField?.filter ?? {}).sort()).toEqual(
      Object.keys(new FilterDataResponseDto({})).sort(),
    );
  });

  it('ignores a value that is not text, as a legacy record may hold', () => {
    const legacy = { state: 7, city: 'Natal', modality: [1, 'SFI_AUCTION'], minPrice: 100000 };

    expect(savedFilterSearchPath(legacy as unknown as SearchedFilter)).toBe(
      '/search?modality=SFI_AUCTION',
    );
  });
});
