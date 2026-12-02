import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_SEARCH, type SearchState } from '@/lib/search-query';
import {
  changeWithNeighborhoods,
  citiesRequest,
  createOptionsLookup,
  neighborhoodsRequest,
  propertyTypesRequest,
  withoutFilterWithNeighborhoods,
} from './search-options';

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const answer = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

describe('the requests of the filter options', () => {
  it('asks for the cities of a state, the neighborhoods of its cities and the types of the active ones', () => {
    expect(citiesRequest('RN').url).toBe('/api/auctions/options/cities?state=RN');
    expect(neighborhoodsRequest('RN', ['Natal', 'São Gonçalo']).url).toBe(
      '/api/auctions/neighborhoods?state=RN&city=Natal&city=S%C3%A3o+Gon%C3%A7alo',
    );
    expect(propertyTypesRequest(null, []).url).toBe('/api/auctions/options/property-types');
    expect(propertyTypesRequest('RN', ['Natal']).url).toBe(
      '/api/auctions/options/property-types?state=RN&city=Natal',
    );
  });
});

describe('createOptionsLookup', () => {
  it('reads the list the request names and asks for each address once', async () => {
    fetchMock.mockResolvedValue(answer({ cities: ['Natal', 7, 'Parnamirim'] }));
    const lookup = createOptionsLookup();

    expect(await lookup(citiesRequest('RN'))).toEqual(['Natal', 'Parnamirim']);
    expect(await lookup(citiesRequest('RN'))).toEqual(['Natal', 'Parnamirim']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('treats an answer without the list as empty', async () => {
    fetchMock.mockResolvedValue(answer({ other: [] }));

    expect(await createOptionsLookup()(citiesRequest('RN'))).toEqual([]);
  });

  it('refuses with the API error and tries again the next time', async () => {
    fetchMock.mockResolvedValueOnce(answer({ code: 'BACKEND_UNAVAILABLE', context: {} }, 502));
    fetchMock.mockResolvedValueOnce(answer({ cities: ['Natal'] }));
    const lookup = createOptionsLookup();

    await expect(lookup(citiesRequest('RN'))).rejects.toMatchObject({
      code: 'BACKEND_UNAVAILABLE',
    });
    expect(await lookup(citiesRequest('RN'))).toEqual(['Natal']);
  });
});

describe('neighborhoods follow their cities (BR-005-09)', () => {
  const search: SearchState = {
    ...EMPTY_SEARCH,
    state: 'RN',
    city: ['Natal', 'Parnamirim'],
    neighborhood: ['Ponta Negra', 'Emaús'],
  };

  it('keeps the neighborhoods of the cities left, asking only when there is something to keep', async () => {
    fetchMock.mockResolvedValue(answer({ neighborhoods: ['Ponta Negra'] }));
    const lookup = createOptionsLookup();

    const next = await changeWithNeighborhoods(lookup, search, { city: ['Natal'] });

    expect(next.neighborhood).toEqual(['Ponta Negra']);
    expect(fetchMock).toHaveBeenCalledWith('/api/auctions/neighborhoods?state=RN&city=Natal');

    fetchMock.mockClear();
    await changeWithNeighborhoods(lookup, { ...search, neighborhood: [] }, { city: ['Natal'] });
    await changeWithNeighborhoods(lookup, search, { occupancy: 'OCCUPIED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('drops them all when the cities go, or the state is cleared with them, without asking', async () => {
    const lookup = createOptionsLookup();

    expect((await changeWithNeighborhoods(lookup, search, { city: [] })).neighborhood).toEqual([]);
    expect(
      (await changeWithNeighborhoods(lookup, search, { state: null, city: ['Natal'] }))
        .neighborhood,
    ).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('drops them when they cannot be checked', async () => {
    fetchMock.mockResolvedValue(answer({ code: 'BACKEND_UNAVAILABLE', context: {} }, 502));

    const next = await changeWithNeighborhoods(createOptionsLookup(), search, { city: ['Natal'] });

    expect(next.neighborhood).toEqual([]);
  });

  it('applies the same rule when a city chip is removed, and leaves other chips alone', async () => {
    fetchMock.mockResolvedValue(answer({ neighborhoods: ['Emaús'] }));
    const lookup = createOptionsLookup();

    const noCity = await withoutFilterWithNeighborhoods(lookup, search, 'city', 'Natal');
    expect(noCity.city).toEqual(['Parnamirim']);
    expect(noCity.neighborhood).toEqual(['Emaús']);

    fetchMock.mockClear();
    const noOccupancy = await withoutFilterWithNeighborhoods(
      lookup,
      { ...search, occupancy: 'OCCUPIED' },
      'occupancy',
    );
    expect(noOccupancy.occupancy).toBeNull();
    expect(noOccupancy.neighborhood).toEqual(['Ponta Negra', 'Emaús']);
    expect(fetchMock).not.toHaveBeenCalled();

    const none = await withoutFilterWithNeighborhoods(lookup, search, 'city');
    expect([none.city, none.neighborhood]).toEqual([[], []]);
  });
});
