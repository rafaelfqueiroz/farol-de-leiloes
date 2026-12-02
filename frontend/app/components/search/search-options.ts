// SPEC-005 BR-005-08, BR-005-09: the lists the filters choose from come from the API, never from a
// fixed table: only the cities, neighborhoods and property types of ACTIVE auctions are offered, and
// cities depend on the state and neighborhoods on the cities. A lookup is cached per address for as
// long as the page lives, so the desktop column and the phone dialog share one call.
import { useCallback, useEffect, useRef, useState } from 'react';
import { readApiError } from '@/lib/api-error';
import { changeSearch, withoutFilter, type FilterKey, type SearchState } from '@/lib/search-query';

export interface OptionsRequest {
  /** The BFF address, query included; also the cache key. */
  url: string;
  /** The property of the answer that holds the list. */
  field: 'cities' | 'neighborhoods' | 'propertyTypes';
}

export type OptionsLookup = (request: OptionsRequest) => Promise<string[]>;

function query(state: string | null, cities: readonly string[]): string {
  const params = new URLSearchParams();
  if (state !== null) params.set('state', state);
  for (const city of cities) params.append('city', city);
  return params.toString();
}

export const citiesRequest = (state: string): OptionsRequest => ({
  url: `/api/auctions/options/cities?${query(state, [])}`,
  field: 'cities',
});

export const neighborhoodsRequest = (state: string, cities: readonly string[]): OptionsRequest => ({
  url: `/api/auctions/neighborhoods?${query(state, cities)}`,
  field: 'neighborhoods',
});

export const propertyTypesRequest = (
  state: string | null,
  cities: readonly string[],
): OptionsRequest => {
  const search = query(state, cities);
  return {
    url: `/api/auctions/options/property-types${search === '' ? '' : `?${search}`}`,
    field: 'propertyTypes',
  };
};

/** One lookup for the page: a failed call is not kept, so the next change tries again. */
export function createOptionsLookup(): OptionsLookup {
  const calls = new Map<string, Promise<string[]>>();
  return (request) => {
    const cached = calls.get(request.url);
    if (cached) return cached;
    const call = (async () => {
      const response = await fetch(request.url);
      if (!response.ok) throw await readApiError(response);
      const body: unknown = await response.json();
      const list = (body as Record<string, unknown> | null)?.[request.field];
      return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
    })();
    calls.set(request.url, call);
    call.catch(() => calls.delete(request.url));
    return call;
  };
}

export interface Options {
  options: readonly string[];
  loading: boolean;
  failed: boolean;
}

const NONE: readonly string[] = [];

/** The list a request asks for; nothing while `request` is null. */
export function useOptions(lookup: OptionsLookup, request: OptionsRequest | null): Options {
  const url = request?.url ?? null;
  const [answer, setAnswer] = useState<{ url: string; options: string[]; failed: boolean } | null>(
    null,
  );

  useEffect(() => {
    if (request === null) return;
    let current = true;
    lookup(request).then(
      (options) => {
        if (current) setAnswer({ url: request.url, options, failed: false });
      },
      () => {
        if (current) setAnswer({ url: request.url, options: [], failed: true });
      },
    );
    return () => {
      current = false;
    };
    // the address stands for the whole request
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookup, url]);

  if (url === null) return { options: NONE, loading: false, failed: false };
  if (answer === null || answer.url !== url) return { options: NONE, loading: true, failed: false };
  return { options: answer.options, loading: false, failed: answer.failed };
}

/** The valid neighborhoods of the cities; none when there is no state or city, or the call fails. */
async function neighborhoodsOf(
  lookup: OptionsLookup,
  state: string | null,
  cities: readonly string[],
): Promise<string[]> {
  if (state === null || cities.length === 0) return [];
  try {
    return await lookup(neighborhoodsRequest(state, cities));
  } catch {
    return [];
  }
}

/**
 * `changeSearch`, with the neighborhoods that still belong to a changed city list (BR-005-09). The
 * lookup is made only when there are neighborhoods to keep; one that cannot be checked is dropped.
 */
export async function changeWithNeighborhoods(
  lookup: OptionsLookup,
  search: SearchState,
  change: Partial<SearchState>,
): Promise<SearchState> {
  const state = 'state' in change ? (change.state ?? null) : search.state;
  const list =
    'city' in change && search.neighborhood.length > 0
      ? await neighborhoodsOf(lookup, state, change.city ?? search.city)
      : undefined;
  return changeSearch(search, change, list);
}

/** `withoutFilter` (a chip's x), with the same neighborhood rule when a city is removed. */
export async function withoutFilterWithNeighborhoods(
  lookup: OptionsLookup,
  search: SearchState,
  key: FilterKey,
  value?: string,
): Promise<SearchState> {
  const list =
    key === 'city' && search.neighborhood.length > 0
      ? await neighborhoodsOf(
          lookup,
          search.state,
          value === undefined ? [] : search.city.filter((city) => city !== value),
        )
      : undefined;
  return withoutFilter(search, key, value, list);
}

/**
 * BR-005-09: a neighborhood check is awaited, and the person may change another filter meanwhile.
 * The result is computed on the latest value (`latest`, a reader from `useLatest`) and, when that moved while the check ran, computed again on the new one: the lookups are
 * cached, so both changes survive instead of the older state overwriting the newer.
 */
export async function onLatest<T>(latest: () => T, compute: (base: T) => Promise<T>): Promise<T> {
  for (;;) {
    const base = latest();
    const next = await compute(base);
    if (latest() === base) return next;
  }
}

/** A reader of the newest `value` (updated after every render), for work that outlives a render. */
export function useLatest<T>(value: T): () => T {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return useCallback(() => ref.current, []);
}
