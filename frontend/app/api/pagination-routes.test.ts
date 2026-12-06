// @vitest-environment node
import { sameSite } from '@/test/bff-requests';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as chat } from './chat/route';
import { GET as importRuns } from './admin/import-runs/route';
import { GET as coupons } from './coupons/route';
import { GET as favorites } from './favorites/route';
import { GET as favoriteCodes } from './favorites/codes/route';
import { GET as invoices } from './office/subscription/invoices/route';
import { GET as officeSubscription } from './office/subscription/route';
import { GET as exportsList } from './privacy/exports/route';
import { GET as reminders } from './reminders/route';
import { GET as savedFilters } from './saved-filters/route';
import { GET as search } from './search/route';
import { sessionCookie } from '@/test/bff-requests';

// AR-35: the BFF forwards `page` and `pageSize` to the backend as sent and nothing else (the old
// `limit`/`offset` are rejected by the backend, so they must never reach it).
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv('BACKEND_API_URL', 'http://backend:3000');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ items: [], total: 0, page: 1, pageSize: 20 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const request = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
  new NextRequest(`http://localhost:3001${path}`, init);
// SC-02: signed in means the session cookie; the BFF builds the Authorization header from it
const signedIn = { headers: sessionCookie('token-a') };
const calledUrl = (call = 0) => String(fetchMock.mock.calls[call]?.[0]);

describe('GET /api/search', () => {
  it('forwards the filters, page and pageSize, and drops limit and offset', async () => {
    await search(request('/api/search?state=SP&city=Natal&page=3&pageSize=50&limit=5&offset=10'));

    const url = new URL(calledUrl());
    expect(url.origin + url.pathname).toBe('http://backend:3000/api/auctions');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      state: 'SP',
      city: 'Natal',
      page: '3',
      pageSize: '50',
    });
  });

  it('forwards every SPEC-005 filter, the sort and the repeated keys, in order', async () => {
    await search(
      request(
        '/api/search?state=RN&city=Natal&city=Parnamirim&neighborhood=Tirol&propertyType=Casa&propertyType=Apartamento' +
          '&modality=SFI_AUCTION&modality=ONLINE_SALES&paymentMethods=FGTS&paymentMethods=FINANCING' +
          '&occupancy=UNOCCUPIED&minPrice=100000.00&maxPrice=300000.00&minDiscount=40&sort=price_asc&page=2&pageSize=40',
      ),
    );

    // the exact query the backend gets: the single values first, then every list value in the
    // order it came, one key per value
    expect(new URL(calledUrl()).search).toBe(
      '?state=RN&occupancy=UNOCCUPIED&minPrice=100000.00&maxPrice=300000.00&minDiscount=40' +
        '&sort=price_asc&page=2&pageSize=40&city=Natal&city=Parnamirim&neighborhood=Tirol' +
        '&propertyType=Casa&propertyType=Apartamento&modality=SFI_AUCTION&modality=ONLINE_SALES' +
        '&paymentMethods=FGTS&paymentMethods=FINANCING',
    );
  });

  it('drops unknown parameters, including ones that look like operators', async () => {
    await search(request('/api/search?state=RN&role=ADMIN&city[$ne]=x&sort=price_asc&foo=bar'));

    expect(Object.fromEntries(new URL(calledUrl()).searchParams)).toEqual({
      state: 'RN',
      sort: 'price_asc',
    });
  });

  it('is public: no Authorization reaches the backend even with a session cookie', async () => {
    await search(request('/api/search?state=RN', signedIn));

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).not.toHaveProperty('Authorization');
    expect(init.headers).not.toHaveProperty('Cookie');
  });
});

// SPEC-012 BR-012-11: the billing history is paged too; `officeId` is the one other parameter
// that reaches the backend, and only as a choice among the caller's own offices.
describe('GET /api/office/subscription/invoices', () => {
  const path = '/api/office/subscription/invoices';

  it('forwards officeId, page and pageSize and nothing else', async () => {
    await invoices(
      request(`${path}?page=2&pageSize=6&officeId=64b7f0000000000000000c01&x=1`, signedIn),
    );

    expect(calledUrl()).toBe(
      'http://backend:3000/api/office/subscription/invoices?officeId=64b7f0000000000000000c01&page=2&pageSize=6',
    );
  });

  it('forwards no query for a request without any', async () => {
    await invoices(request(path, signedIn));

    expect(calledUrl()).toBe('http://backend:3000/api/office/subscription/invoices');
  });

  it('answers 401 UNAUTHENTICATED without calling the backend when signed out', async () => {
    const response = await invoices(request(path));

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('GET /api/office/subscription', () => {
  it('forwards only the office choice', async () => {
    await officeSubscription(
      request('/api/office/subscription?officeId=64b7f0000000000000000c01&page=3', signedIn),
    );

    expect(calledUrl()).toBe(
      'http://backend:3000/api/office/subscription?officeId=64b7f0000000000000000c01',
    );
  });
});

describe.each([
  ['favorites', favorites, '/api/favorites'],
  ['reminders', reminders, '/api/reminders'],
  ['saved filters', savedFilters, '/api/saved-filters'],
  ['coupons', coupons, '/api/coupons'],
  // SPEC-004 BR-004-28: the admins' Import Runs
  ['import runs', importRuns, '/api/admin/import-runs'],
  // SPEC-010 BR-010-11: the account's own exports, newest first
  ['exports', exportsList, '/api/privacy/exports'],
])('GET %s', (_name, handler, path) => {
  it('forwards page and pageSize and nothing else', async () => {
    await handler(request(`${path}?page=2&pageSize=100&owner=other`, signedIn));

    expect(calledUrl()).toBe(`http://backend:3000${path}?page=2&pageSize=100`);
  });

  it('forwards no query for a request without pagination', async () => {
    await handler(request(path, signedIn));

    expect(calledUrl()).toBe(`http://backend:3000${path}`);
  });

  it('answers 401 UNAUTHENTICATED without calling the backend when signed out', async () => {
    const response = await handler(request(path));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: 'UNAUTHENTICATED', context: {} });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// SPEC-007 BR-007-05, DL-007-09: the list page asks for the whole list, the unavailable ones too.
// SC-10: only the two booleans reach the backend; anything else is dropped, not forwarded.
describe('GET /api/favorites includeUnavailable', () => {
  it.each(['true', 'false'])('forwards includeUnavailable=%s after the paging', async (flag) => {
    await favorites(
      request(`/api/favorites?includeUnavailable=${flag}&page=2&pageSize=20`, signedIn),
    );

    expect(calledUrl()).toBe(
      `http://backend:3000/api/favorites?page=2&pageSize=20&includeUnavailable=${flag}`,
    );
  });

  it.each(['1', 'yes', '', 'TRUE', '$ne'])('drops includeUnavailable=%j', async (value) => {
    await favorites(request(`/api/favorites?includeUnavailable=${value}&page=1`, signedIn));

    expect(calledUrl()).toBe('http://backend:3000/api/favorites?page=1');
  });
});

describe('GET /api/favorites/codes', () => {
  it('proxies the codes of the favourites, signed in', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ codes: ['A1', 'A2'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const response = await favoriteCodes(request('/api/favorites/codes', signedIn));

    expect(calledUrl()).toBe('http://backend:3000/api/favorites/codes');
    expect(await response.json()).toEqual({ codes: ['A1', 'A2'] });
  });

  it('answers 401 UNAUTHENTICATED when signed out', async () => {
    const response = await favoriteCodes(request('/api/favorites/codes'));
    expect(response.status).toBe(401);
  });
});

describe('POST /api/chat', () => {
  it('searches with the page and pageSize the AI extraction answered with', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ state: 'RN', page: 2, pageSize: 20 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [], total: 0, page: 2, pageSize: 20 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

    const response = await chat(
      request('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: 'casa em Natal' }),
        headers: { ...sameSite, ...sessionCookie('token-a') },
      }),
    );

    expect(calledUrl(0)).toBe('http://backend:3000/api/ai/extract-params');
    expect(Object.fromEntries(new URL(calledUrl(1)).searchParams)).toEqual({
      state: 'RN',
      page: '2',
      pageSize: '20',
    });
    expect(await response.json()).toMatchObject({ page: 2, pageSize: 20 });
  });

  it('does not send limit or offset even when the extraction still carries them', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ state: 'RN', limit: 10, offset: 0 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));

    await chat(
      request('/api/chat', {
        method: 'POST',
        body: '{}',
        headers: { ...sameSite, ...sessionCookie('token-a') },
      }),
    );

    expect(Object.fromEntries(new URL(calledUrl(1)).searchParams)).toEqual({ state: 'RN' });
  });

  it('forwards an extraction error as { code, context } untouched (AR-38)', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: 'VALIDATION_FAILED', context: { fields: ['message'] } }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    const response = await chat(
      request('/api/chat', {
        method: 'POST',
        body: '{}',
        headers: { ...sameSite, ...sessionCookie('token-a') },
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      code: 'VALIDATION_FAILED',
      context: { fields: ['message'] },
    });
  });
});
