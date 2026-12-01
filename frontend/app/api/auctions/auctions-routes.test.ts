// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionCookie } from '@/test/bff-requests';
import { GET as auctionByCode } from './[code]/route';
import { GET as matriculaLink } from './[code]/matricula-link/route';
import { GET as lastUpdate } from './last-update/route';
import { GET as neighborhoods } from './neighborhoods/route';
import { GET as cityOptions } from './options/cities/route';
import { GET as propertyTypeOptions } from './options/property-types/route';

// SPEC-005: the public lookups forward only their own parameters (lists as repeated keys), and the
// matrícula link is signed-in and never stored. The shared proxy rules (method, X-Forwarded-For on
// every route, Authorization only when signed in) are in bff-routes.test.ts.
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv('BACKEND_API_URL', 'http://backend:3000');
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const reply = (status: number, body: unknown = { ok: true }) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const request = (path: string, headers?: Record<string, string>) =>
  new NextRequest(`http://localhost:3001${path}`, { headers });
const calledUrl = () => new URL(String(fetchMock.mock.calls[0]?.[0]));

describe('public lookups', () => {
  beforeEach(() => {
    fetchMock.mockResolvedValue(reply(200));
  });

  it('cities: forwards the state and drops the rest', async () => {
    await cityOptions(request('/api/auctions/options/cities?state=RN&x=1&city=Natal'));

    const url = calledUrl();
    expect(url.pathname).toBe('/api/auctions/options/cities');
    expect(Object.fromEntries(url.searchParams)).toEqual({ state: 'RN' });
  });

  it('property types: forwards the state and every city, repeated', async () => {
    await propertyTypeOptions(
      request('/api/auctions/options/property-types?state=RN&city=Natal&city=Parnamirim&x=1'),
    );

    const url = calledUrl();
    expect(url.pathname).toBe('/api/auctions/options/property-types');
    expect(url.searchParams.get('state')).toBe('RN');
    expect(url.searchParams.getAll('city')).toEqual(['Natal', 'Parnamirim']);
    expect(url.searchParams.has('x')).toBe(false);
  });

  it('neighborhoods: forwards the state and several cities', async () => {
    await neighborhoods(
      request('/api/auctions/neighborhoods?state=RN&city=Natal&city=Parnamirim&sort=x'),
    );

    const url = calledUrl();
    expect(url.pathname).toBe('/api/auctions/neighborhoods');
    expect(url.searchParams.getAll('city')).toEqual(['Natal', 'Parnamirim']);
    expect(url.searchParams.has('sort')).toBe(false);
  });

  it('last-update: reaches its own backend path, not the property route', async () => {
    await lastUpdate(request('/api/auctions/last-update?code=1'));

    const url = calledUrl();
    expect(url.pathname).toBe('/api/auctions/last-update');
    expect(url.search).toBe('');
  });
});

describe('GET /api/auctions/:code/matricula-link', () => {
  const call = (code: string, headers?: Record<string, string>) =>
    matriculaLink(request(`/api/auctions/${encodeURIComponent(code)}/matricula-link`, headers), {
      params: Promise.resolve({ code }),
    });

  it('answers 401 without a session cookie and calls no backend', async () => {
    const response = await call('1444400000001');

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: 'UNAUTHENTICATED', context: {} });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards the Bearer token built from the cookie', async () => {
    fetchMock.mockResolvedValue(reply(200, { url: 'https://x', expiresInSeconds: 60 }));

    const response = await call('1444400000001', sessionCookie('token-a'));

    expect(response.status).toBe(200);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a' });
  });

  it.each([200, 401, 403, 404, 429])('answers %i with Cache-Control: no-store', async (status) => {
    fetchMock.mockResolvedValue(reply(status, { code: 'X', context: {} }));

    const response = await call('1444400000001', sessionCookie('token-a'));

    expect(response.status).toBe(status);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('forwards a real code, as a path segment of its own', async () => {
    fetchMock.mockResolvedValue(reply(200, { url: 'https://x', expiresInSeconds: 60 }));

    await call('1444400000001', sessionCookie('token-a'));

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'http://backend:3000/api/auctions/1444400000001/matricula-link',
    );
  });

  it.each(['..', '.', '../a b', 'a/b', '%2e%2e', '1444400000001/x', ''])(
    'answers 404 AUCTION_NOT_FOUND, no-store, to %j without calling the backend',
    async (code) => {
      const response = await call(code, sessionCookie('token-a'));

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ code: 'AUCTION_NOT_FOUND', context: {} });
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe('GET /api/auctions/:code', () => {
  const call = (code: string) =>
    auctionByCode(request(`/api/auctions/${encodeURIComponent(code)}`), {
      params: Promise.resolve({ code }),
    });

  it('forwards a real code, as a path segment of its own', async () => {
    fetchMock.mockResolvedValue(reply(200));

    await call('1444400000001');

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'http://backend:3000/api/auctions/1444400000001',
    );
  });

  it.each(['..', '.', '../a b', 'a/b', '%2e%2e', ''])(
    'answers 404 AUCTION_NOT_FOUND to %j without calling the backend',
    async (code) => {
      const response = await call(code);

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ code: 'AUCTION_NOT_FOUND', context: {} });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});
