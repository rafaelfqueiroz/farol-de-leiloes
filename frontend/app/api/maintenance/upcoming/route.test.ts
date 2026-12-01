// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

// SPEC-003 BR-003-03, SC-07, AR-38: the public re-check of the maintenance banner.
// It is covered here and not in the table of app/api/bff-routes.test.ts: that table asserts the
// backend's body and status passed through untouched, and this route reshapes the answer (a
// snapshot, or 502 whatever went wrong). The header rules the table applies are repeated below.
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.stubEnv('BACKEND_API_URL', 'http://backend:3000');
  vi.stubGlobal('fetch', fetchMock.mockReset());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const request = (headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost:3001/api/maintenance/upcoming', { headers });
const sentHeaders = () => fetchMock.mock.calls[0]?.[1]?.headers;

describe('GET /api/maintenance/upcoming', () => {
  it('answers the snapshot, never stored', async () => {
    fetchMock.mockResolvedValue(Response.json({ items: [] }));

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({ windows: [], checkedAt: expect.any(String) });
    expect(sentHeaders()).toEqual({ Accept: 'application/json' });
  });

  it("passes the caller's X-Forwarded-For chain on, and nothing else of the browser's (AR-02, SC-04)", async () => {
    fetchMock.mockResolvedValue(Response.json({ items: [] }));

    await GET(
      request({
        'X-Forwarded-For': '203.0.113.10',
        Cookie: 'analytics=secret',
        Authorization: 'Bearer from-the-browser',
        'X-Real-IP': '198.51.100.1',
        Forwarded: 'for=198.51.100.1',
      }),
    );

    expect(sentHeaders()).toEqual({
      Accept: 'application/json',
      'X-Forwarded-For': '203.0.113.10',
    });
  });

  it('forwards no X-Forwarded-For when the chain has an invalid entry (SC-04)', async () => {
    fetchMock.mockResolvedValue(Response.json({ items: [] }));

    await GET(request({ 'X-Forwarded-For': '203.0.113.10, nope' }));

    expect(sentHeaders()).toEqual({ Accept: 'application/json' });
  });

  it('answers 502 BACKEND_UNAVAILABLE when the backend cannot say', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    const response = await GET(request());

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ code: 'BACKEND_UNAVAILABLE', context: {} });
  });
});
