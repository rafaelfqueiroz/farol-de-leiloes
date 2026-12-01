import { describe, expect, it } from 'vitest';
import {
  changeSearch,
  countApplied,
  EMPTY_SEARCH,
  parseSearchParams,
  toApiQuery,
  toPageQuery,
  withoutFilter,
  type SearchState,
} from './search-query';

const parse = (query: string) => parseSearchParams(new URLSearchParams(query));

const FULL: SearchState = {
  state: 'RN',
  city: ['Natal', 'Parnamirim'],
  neighborhood: ['Tirol'],
  propertyType: ['Casa', 'Apartamento'],
  modality: ['SFI_AUCTION', 'ONLINE_SALES'],
  paymentMethods: ['FGTS', 'FINANCING'],
  occupancy: 'UNOCCUPIED',
  minPrice: '100000.00',
  maxPrice: '300000.50',
  minDiscount: 40,
  sort: 'price_desc',
  page: 3,
  pageSize: 40,
};

describe('parseSearchParams', () => {
  it('reads an empty URL as the default search', () => {
    expect(parse('')).toEqual(EMPTY_SEARCH);
  });

  it('round-trips a full search through its canonical URL', () => {
    expect(parse(toPageQuery(FULL))).toEqual(FULL);
  });

  it('keeps repeated keys and drops duplicates and blanks', () => {
    const search = parse('city=Natal&city=Natal&city=%20&city=Parnamirim');
    expect(search.city).toEqual(['Natal', 'Parnamirim']);
  });

  it('drops invalid values instead of repairing them', () => {
    const search = parse(
      'state=RNX&modality=NOPE&occupancy=MAYBE&paymentMethods=GOLD&minPrice=10,5&maxPrice=abc' +
        '&minDiscount=45&sort=random&page=0&pageSize=7',
    );
    expect(search).toEqual(EMPTY_SEARCH);
  });

  it.each([['1e3'], ['-1'], ['2.5'], ['02'], ['abc']])('refuses the page %s', (page) => {
    expect(parse(`page=${page}`).page).toBe(1);
  });

  it('upper-cases a valid UF', () => {
    expect(parse('state=rn').state).toBe('RN');
  });

  it('accepts only the three page sizes', () => {
    expect([20, 40, 60, 100, 10].map((n) => parse(`pageSize=${n}`).pageSize)).toEqual([
      20, 40, 60, 20, 20,
    ]);
  });

  it('accepts a discount from 10 to 90 in steps of 10', () => {
    expect([10, 90, 0, 100, 15].map((n) => parse(`minDiscount=${n}`).minDiscount)).toEqual([
      10,
      90,
      null,
      null,
      null,
    ]);
  });

  it('keeps money as the string it was written in', () => {
    expect(parse('minPrice=1234.5&maxPrice=2000').minPrice).toBe('1234.5');
    expect(parse('maxPrice=2000').maxPrice).toBe('2000');
  });

  it('caps a list and drops a text over the backend limit', () => {
    const many = Array.from({ length: 40 }, (_, i) => `city=C${i}`).join('&');
    expect(parse(many).city).toHaveLength(30);
    expect(parse(`city=${'x'.repeat(101)}`).city).toEqual([]);
  });
});

describe('toPageQuery', () => {
  it('omits every default', () => {
    expect(toPageQuery(EMPTY_SEARCH)).toBe('');
    expect(toPageQuery({ ...EMPTY_SEARCH, sort: 'date_asc', pageSize: 20, page: 1 })).toBe('');
  });

  it('writes one key per value in a stable order', () => {
    expect(toPageQuery(FULL)).toBe(
      'state=RN&city=Natal&city=Parnamirim&neighborhood=Tirol&propertyType=Casa&propertyType=Apartamento' +
        '&modality=SFI_AUCTION&modality=ONLINE_SALES&paymentMethods=FGTS&paymentMethods=FINANCING' +
        '&occupancy=UNOCCUPIED&minPrice=100000.00&maxPrice=300000.50&minDiscount=40&sort=price_desc&pageSize=40&page=3',
    );
  });

  it('gives the same URL for the same search whatever the order it was typed in', () => {
    expect(toPageQuery(parse('sort=price_asc&paymentMethods=FINANCING&paymentMethods=FGTS'))).toBe(
      'paymentMethods=FGTS&paymentMethods=FINANCING&sort=price_asc',
    );
  });
});

describe('toApiQuery', () => {
  it('always carries the sort and the page', () => {
    expect(toApiQuery(EMPTY_SEARCH)).toBe('sort=date_asc&page=1&pageSize=20');
  });

  it('carries every filter as repeated keys', () => {
    const params = new URLSearchParams(toApiQuery(FULL));
    expect(params.getAll('city')).toEqual(['Natal', 'Parnamirim']);
    expect(params.get('minDiscount')).toBe('40');
    expect(params.get('page')).toBe('3');
  });
});

describe('changeSearch', () => {
  it('goes back to page 1 when a filter changes (#46)', () => {
    expect(changeSearch(FULL, { occupancy: 'OCCUPIED' }).page).toBe(1);
    expect(changeSearch(FULL, { city: ['Natal'] }).page).toBe(1);
  });

  it('goes back to page 1 when the page size or the sort changes', () => {
    expect(changeSearch(FULL, { pageSize: 60 }).page).toBe(1);
    expect(changeSearch(FULL, { sort: 'price_asc' }).page).toBe(1);
  });

  it('keeps the page it was asked for when only the page changes', () => {
    expect(changeSearch(FULL, { page: 5 }).page).toBe(5);
  });
});

describe('countApplied and withoutFilter', () => {
  it('counts each group once, and the price range once', () => {
    expect(countApplied(EMPTY_SEARCH)).toBe(0);
    expect(countApplied(FULL)).toBe(9);
    expect(countApplied({ ...EMPTY_SEARCH, maxPrice: '10.00' })).toBe(1);
  });

  it('does not count the sort, the page or the page size', () => {
    expect(countApplied({ ...EMPTY_SEARCH, sort: 'price_asc', page: 4, pageSize: 60 })).toBe(0);
  });

  it('removes one value of a list and goes back to page 1', () => {
    const next = withoutFilter(FULL, 'propertyType', 'Casa');
    expect(next.propertyType).toEqual(['Apartamento']);
    expect(next.page).toBe(1);
  });

  it('removes a whole group, or a single-valued filter', () => {
    expect(withoutFilter(FULL, 'modality').modality).toEqual([]);
    expect(withoutFilter(FULL, 'occupancy').occupancy).toBeNull();
    expect(withoutFilter(FULL, 'minPrice').minPrice).toBeNull();
    expect(withoutFilter(FULL, 'minDiscount').minDiscount).toBeNull();
  });

  it('removing the state removes its cities and neighborhoods', () => {
    const next = withoutFilter(FULL, 'state');
    expect(next).toMatchObject({ state: null, city: [], neighborhood: [] });
  });

  it('removing the last city removes the neighborhoods that depended on it', () => {
    const one = { ...FULL, city: ['Natal'] };
    expect(withoutFilter(one, 'city', 'Natal')).toMatchObject({ city: [], neighborhood: [] });
    // no list of valid neighborhoods passed: the neighborhood is cleared (BR-005-05)
    expect(withoutFilter(FULL, 'city', 'Natal')).toMatchObject({
      city: ['Parnamirim'],
      neighborhood: [],
    });
    // the caller's list for the remaining cities keeps the neighborhoods still valid
    expect(withoutFilter(FULL, 'city', 'Natal', ['Tirol', 'Cohabinal'])).toMatchObject({
      city: ['Parnamirim'],
      neighborhood: ['Tirol'],
    });
    expect(withoutFilter(FULL, 'city').neighborhood).toEqual([]);
  });
});

describe('the state/city/neighborhood dependency (BR-005-05)', () => {
  it('a different state clears the cities and the neighborhoods', () => {
    const next = changeSearch(FULL, { state: 'SP' });
    expect(next).toMatchObject({ state: 'SP', city: [], neighborhood: [] });
  });

  it('the same state keeps them', () => {
    expect(changeSearch(FULL, { state: 'RN' })).toMatchObject({
      city: ['Natal', 'Parnamirim'],
      neighborhood: ['Tirol'],
    });
  });

  it('a change of the city list prunes the neighborhoods against the list passed', () => {
    const next = changeSearch(
      { ...FULL, neighborhood: ['Tirol', 'Cohabinal', 'Centro'] },
      { city: ['Natal'] },
      ['Tirol', 'Centro'],
    );
    expect(next.neighborhood).toEqual(['Tirol', 'Centro']);
  });

  it('a change of the city list clears the neighborhoods when no list is passed', () => {
    expect(changeSearch(FULL, { city: ['Natal'] }).neighborhood).toEqual([]);
  });

  it('a change that leaves the city list as it was keeps the neighborhoods', () => {
    expect(changeSearch(FULL, { occupancy: 'OCCUPIED' }).neighborhood).toEqual(['Tirol']);
  });
});
