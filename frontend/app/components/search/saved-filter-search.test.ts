import { describe, expect, it } from 'vitest';
import { EMPTY_SEARCH, toPageQuery, type SearchState } from '@/lib/search-query';
import {
  searchFromFilterData,
  searchHrefFromFilterData,
  toFilterData,
} from './saved-filter-search';

const FULL: SearchState = {
  state: 'RN',
  city: ['Natal', 'Parnamirim'],
  neighborhood: ['Ponta Negra'],
  propertyType: ['Casa'],
  modality: ['SFI_AUCTION', 'ONLINE_SALES'],
  paymentMethods: ['FGTS', 'FINANCING'],
  occupancy: 'UNOCCUPIED',
  minPrice: '100000.00',
  maxPrice: '300000',
  minDiscount: 30,
  sort: 'price_desc',
  page: 4,
  pageSize: 40,
};

describe('toFilterData (BR-007-10)', () => {
  it('sends every filter and the sort in the API shapes, without the page', () => {
    expect(toFilterData(FULL)).toEqual({
      state: 'RN',
      city: ['Natal', 'Parnamirim'],
      neighborhood: ['Ponta Negra'],
      propertyType: ['Casa'],
      modality: ['SFI_AUCTION', 'ONLINE_SALES'],
      paymentMethods: ['FGTS', 'FINANCING'],
      occupancy: 'UNOCCUPIED',
      minPrice: '100000.00',
      maxPrice: '300000',
      minDiscount: '30.00',
      sort: 'price_desc',
    });
  });

  it('leaves out what is not set, but always sends the sort', () => {
    expect(toFilterData(EMPTY_SEARCH)).toEqual({ sort: 'date_asc' });
  });

  it('never copies the lists of the search (a later change must not reach the saved body)', () => {
    const data = toFilterData(FULL);
    expect(data.city).not.toBe(FULL.city);
  });
});

describe('searchFromFilterData', () => {
  const current: SearchState = { ...EMPTY_SEARCH, sort: 'discount_desc', pageSize: 60, page: 3 };

  it('round-trips what was saved, from page 1 and with the page size in use', () => {
    const result = searchFromFilterData(toFilterData(FULL), current);

    expect(result).toEqual({ ...FULL, page: 1, pageSize: 60 });
  });

  it('drops what the search refuses and keeps the rest', () => {
    const result = searchFromFilterData(
      {
        state: 'RN',
        city: ['Natal', 'Natal, Parnamirim', 'x'.repeat(101)],
        modality: ['SFI_AUCTION', 'LEGACY'],
        paymentMethods: ['PIX'],
        occupancy: 'SOMETIMES',
        minPrice: '1e6',
        maxPrice: '200000.00',
        minDiscount: '45.00',
        sort: 'cheapest',
      },
      current,
    );

    expect(toPageQuery(result)).toBe(
      'state=RN&city=Natal&modality=SFI_AUCTION&maxPrice=200000.00&sort=discount_desc&pageSize=60',
    );
  });

  it('drops a minimum above the maximum, as the URL does', () => {
    const result = searchFromFilterData({ minPrice: '300000.00', maxPrice: '100000.00' }, current);

    expect([result.minPrice, result.maxPrice]).toEqual([null, null]);
  });

  it('accepts a discount written as a whole number or with one or two zero decimals', () => {
    for (const written of ['40', '40.0', '40.00']) {
      expect(searchFromFilterData({ minDiscount: written }, current).minDiscount).toBe(40);
    }
    for (const written of ['45', '40.50', '100', '0', 'abc', '1e1']) {
      expect(searchFromFilterData({ minDiscount: written }, current).minDiscount).toBeNull();
    }
  });

  it('keeps no city without a state, and no neighborhood without a city (BR-005-09)', () => {
    expect(
      searchFromFilterData({ city: ['Natal'], neighborhood: ['Ponta Negra'] }, current),
    ).toMatchObject({ state: null, city: [], neighborhood: [] });
    expect(
      searchFromFilterData({ state: 'RN', neighborhood: ['Ponta Negra'] }, current),
    ).toMatchObject({ state: 'RN', city: [], neighborhood: [] });
  });

  it('uses the sort it was saved with, and the current one when it has none', () => {
    expect(searchFromFilterData({ sort: 'price_asc' }, current).sort).toBe('price_asc');
    expect(searchFromFilterData({}, current).sort).toBe('discount_desc');
  });

  it('ignores values that are not text, as a legacy or foreign record may hold', () => {
    const result = searchFromFilterData(
      {
        state: 7,
        city: 'Natal',
        modality: [1, 'SFI_AUCTION', null],
        minPrice: 100000,
        minDiscount: 30,
        sort: 9,
      } as never,
      current,
    );

    expect(toPageQuery(result)).toBe('modality=SFI_AUCTION&sort=discount_desc&pageSize=60');
  });
});

describe('searchHrefFromFilterData (SPEC-007 "Ver imóveis")', () => {
  it('is the search page with what the filter asks for, from page 1, in the saved order', () => {
    expect(
      searchHrefFromFilterData({
        state: 'RN',
        city: ['Natal'],
        neighborhood: ['Ponta Negra'],
        minPrice: '100000.00',
        sort: 'price_desc',
      }),
    ).toBe(
      '/search?state=RN&city=Natal&neighborhood=Ponta+Negra&minPrice=100000.00&sort=price_desc',
    );
  });

  it('keeps a neighborhood with no properties today (BR-007-10) and drops what the search refuses', () => {
    expect(
      searchHrefFromFilterData({
        state: 'RN',
        city: ['Natal'],
        neighborhood: ['Ponta Negra'],
        modality: ['AUCTION_LEGACY'],
      }),
    ).toBe('/search?state=RN&city=Natal&neighborhood=Ponta+Negra');
  });

  it('is the bare search for a filter with nothing set, in the default order', () => {
    expect(searchHrefFromFilterData({})).toBe('/search');
    expect(searchHrefFromFilterData({ sort: 'date_asc' })).toBe('/search');
  });
});
