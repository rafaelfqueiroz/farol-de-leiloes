// @vitest-environment node
import { readdirSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publicEnv } from '@/lib/env';
import { sessionCookie } from '@/test/bff-requests';
import { GET, POST } from './[token]/route';
import { POST as confirm } from './confirm/route';
import { POST as status } from './status/route';

// SPEC-008 BR-008-12, RFC 8058, SC-02: the address in List-Unsubscribe. A mail program posts to it
// with no Origin and no cookie; a person or a scanner may open it, which changes nothing. The
// page's own routes keep the origin check.
const fetchMock = vi.fn();
const reportClientError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/report-client-error', () => ({ reportClientError }));

const TOKEN = 'Ab1_-'.repeat(12).slice(0, 56);

beforeEach(() => {
  vi.stubEnv('BACKEND_API_URL', 'http://backend:3000');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
});

afterEach(() => {
  fetchMock.mockReset();
  reportClientError.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const context = (token: string) => ({ params: Promise.resolve({ token }) });

/** As a mail provider sends it: a form body, no Origin, no cookie. */
const oneClick = (token = TOKEN, headers: Record<string, string> = {}) =>
  POST(
    new NextRequest(`http://localhost:3001/api/unsubscribe/${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
      body: 'List-Unsubscribe=One-Click',
    }),
    context(token),
  );

const sent = () => fetchMock.mock.calls[0] as [string, RequestInit];

describe('POST /api/unsubscribe/:token', () => {
  it('takes the mail program’s post with no origin and no cookie, and answers 200 with no body', async () => {
    const response = await oneClick();

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('set-cookie')).toBeNull();
    const [url, init] = sent();
    expect(url).toBe('http://backend:3000/api/unsubscribe/one-click');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ token: TOKEN });
  });

  it('takes a multipart body too', async () => {
    const body = new FormData();
    body.set('List-Unsubscribe', 'One-Click');

    const response = await POST(
      new NextRequest(`http://localhost:3001/api/unsubscribe/${TOKEN}`, { method: 'POST', body }),
      context(TOKEN),
    );

    expect(response.status).toBe(200);
  });

  it('forwards neither a session nor anything else of the request, only the caller’s address', async () => {
    await oneClick(TOKEN, {
      ...sessionCookie('token-a'),
      Authorization: 'Bearer from-the-caller',
      'X-Forwarded-For': '203.0.113.7',
      Origin: 'https://elsewhere.example.test',
    });

    expect(sent()[1].headers).toEqual({
      'Content-Type': 'application/json',
      'X-Forwarded-For': '203.0.113.7',
    });
  });

  it.each([
    [404, 'UNSUBSCRIBE_LINK_INVALID'],
    [429, 'TOO_MANY_REQUESTS'],
  ])('hands on the API’s %i %s', async (code, error) => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ code: error, context: {} }), { status: code }),
    );

    const response = await oneClick();

    expect(response.status).toBe(code);
    expect(await response.json()).toEqual({ code: error, context: {} });
  });

  it.each(['has.dot', 'a'.repeat(513), 'sp ace'])(
    'refuses what cannot be a token without calling the API',
    async (token) => {
      const response = await oneClick(token);

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ code: 'UNSUBSCRIBE_LINK_INVALID', context: {} });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('SC-15: answers 502 when the API cannot be reached, and reports no token', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    const response = await oneClick();

    expect(response.status).toBe(502);
    expect(reportClientError).toHaveBeenCalledWith(expect.any(TypeError), {
      where: 'api/unsubscribe/:token POST',
    });
    expect(JSON.stringify(reportClientError.mock.calls)).not.toContain(TOKEN);
  });
});

describe('GET /api/unsubscribe/:token (choice 13 A)', () => {
  const open = (token: string) =>
    GET(new NextRequest(`http://localhost:3001/api/unsubscribe/${token}`), context(token));

  it('changes nothing: it redirects to the page, with the token in the fragment', async () => {
    const response = await open(TOKEN);

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(
      `${new URL(publicEnv.siteUrl).origin}/avisos/cancelar#${TOKEN}`,
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends what cannot be a token to the page with none, which says the link is not good', async () => {
    const response = await open('has.dot');

    expect(response.headers.get('location')).toBe(
      `${new URL(publicEnv.siteUrl).origin}/avisos/cancelar`,
    );
  });
});

describe('the page’s own routes keep the origin check (SC-02)', () => {
  it.each([
    ['status', status],
    ['confirm', confirm],
  ])('refuses %s from another origin, without calling the API', async (name, handler) => {
    const response = await handler(
      new NextRequest(`http://localhost:3001/api/unsubscribe/${name}`, {
        method: 'POST',
        headers: { Origin: 'https://elsewhere.example.test' },
        body: JSON.stringify({ token: TOKEN }),
      }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// Owner decision of 2026-12-25: a link only turns e-mails off.
describe('BR-008-37: nothing public turns e-mails on', () => {
  it('serves one-click, status and confirm, and no other route', () => {
    const routes = readdirSync(__dirname, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    expect(routes).toEqual(['[token]', 'confirm', 'status']);
  });

  it('a former undo request reaches the one-click address as a token, and is not found', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ code: 'UNSUBSCRIBE_LINK_INVALID', context: {} }), {
        status: 404,
      }),
    );

    const response = await oneClick('undo');

    expect(response.status).toBe(404);
    expect(sent()[0]).toBe('http://backend:3000/api/unsubscribe/one-click');
    expect(JSON.parse(sent()[1].body as string)).toEqual({ token: 'undo' });
  });
});
