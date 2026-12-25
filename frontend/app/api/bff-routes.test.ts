// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as auctionByCode } from './auctions/[code]/route';
import { GET as matriculaLink } from './auctions/[code]/matricula-link/route';
import { GET as lastUpdate } from './auctions/last-update/route';
import { GET as neighborhoods } from './auctions/neighborhoods/route';
import { GET as cityOptions } from './auctions/options/cities/route';
import { GET as propertyTypeOptions } from './auctions/options/property-types/route';
import { GET as search } from './search/route';
import { POST as changePassword } from './auth/change-password/route';
import { POST as googleCancel } from './auth/google/cancel/route';
import { POST as googleComplete } from './auth/google/complete/route';
import { POST as googleExchange } from './auth/google/exchange/route';
import { POST as login } from './auth/login/route';
import { POST as logout } from './auth/logout/route';
import { GET as me } from './auth/me/route';
import { GET as fullProfile } from './auth/profile/full/route';
import { PATCH as updateProfile } from './auth/profile/route';
import { POST as register } from './auth/register/route';
import { POST as resendVerification } from './auth/resend-verification/route';
import { POST as resetPasswordRequest } from './auth/reset-password-request/route';
import { POST as resetPassword } from './auth/reset-password/route';
import { POST as setPassword } from './auth/set-password/route';
import { GET as verificationStatus } from './auth/verification-status/route';
import { POST as verifyEmail } from './auth/verify-email/route';
import { PATCH as invalidateCoupon } from './coupons/[id]/invalidate/route';
import { POST as createCoupon } from './coupons/route';
import { POST as validateCoupon } from './coupons/validate/route';
import { DELETE as deleteFavorite } from './favorites/[code]/route';
import { GET as favoriteCodes } from './favorites/codes/route';
import { POST as addFavorite } from './favorites/route';
import {
  GET as notificationPreferences,
  PUT as saveNotificationPreferences,
} from './notifications/preferences/route';
import { GET as officeSubscription } from './office/subscription/route';
import { POST as billingPortal } from './office/subscription/billing-portal/route';
import { POST as cancelSubscription } from './office/subscription/cancel/route';
import { POST as changePlan } from './office/subscription/change/route';
import { POST as changePreview } from './office/subscription/change-preview/route';
import { POST as startCheckout } from './office/subscription/checkout/route';
import { GET as currentLegal } from './legal/current/route';
import { POST as acceptTerms } from './privacy/accept/route';
import { GET as acceptances } from './privacy/acceptances/route';
import { POST as deleteAccount } from './privacy/delete-account/route';
import { GET as downloadExport } from './privacy/exports/[id]/download/route';
import { GET as listExports, POST as requestExport } from './privacy/exports/route';
import { GET as myData } from './privacy/my-data/route';
import {
  GET as whatsappConsent,
  POST as answerWhatsappConsent,
} from './privacy/whatsapp-consent/route';
import { POST as undoCancel } from './office/subscription/undo-cancel/route';
import { GET as plans } from './plans/route';
import { GET as checkoutStatus } from './subscriptions/checkout/[ref]/status/route';
import { DELETE as deleteReminder, PATCH as updateReminder } from './reminders/[id]/route';
import { POST as createReminder } from './reminders/route';
import { GET as scheduledReminderCount } from './reminders/scheduled/count/route';
import {
  DELETE as deleteSavedFilter,
  PATCH as renameSavedFilter,
} from './saved-filters/[id]/route';
import { PATCH as setSavedFilterAlerts } from './saved-filters/[id]/alerts/route';
import { POST as createSavedFilter } from './saved-filters/route';
import { POST as sendSupport } from './support/route';
import { GET as supportContact } from './support/contact/route';
import { GET as myRequests } from './support/mine/route';
import { POST as withdrawAccess } from './support/mine/[id]/withdraw-data-access/route';
import { POST as unsubscribeConfirm } from './unsubscribe/confirm/route';
import { POST as unsubscribeStatus } from './unsubscribe/status/route';
import { POST as unsubscribeUndo } from './unsubscribe/undo/route';
import { GET as searchAccounts } from './admin/accounts/route';
import { GET as importRuns } from './admin/import-runs/route';
import { GET as accountRecord } from './admin/accounts/[id]/route';
import { POST as deactivateAccount } from './admin/accounts/[id]/deactivate/route';
import { POST as reactivateAccount } from './admin/accounts/[id]/reactivate/route';
import { POST as closeAccount } from './admin/accounts/[id]/close/route';
import { GET as supportQueue } from './admin/support-requests/route';
import { GET as supportDetail } from './admin/support-requests/[id]/route';
import { POST as closeRequest } from './admin/support-requests/[id]/close/route';
import { POST as openAccess } from './admin/support-requests/[id]/grant/route';
import { PLAIN_SESSION_COOKIE } from '@/lib/session-cookie';
import { sameSite, sessionCookie } from '@/test/bff-requests';

// AR-02, AR-42, SC-02: every route handler under app/api is a thin BFF over the backend. It
// forwards the method and the JSON body to the matching backend path, builds the Authorization
// header from the session cookie on signed-in routes only (the browser's own Authorization header
// is ignored), passes Caddy's validated X-Forwarded-For chain on (SC-04, BR-001-15: the
// backend's per-origin limits see the browser and not the BFF), refuses a state-changing request from another origin with 403 FORBIDDEN, and
// answers 401 UNAUTHENTICATED itself, without calling the backend, when a signed-in route gets no
// cookie. The paged list handlers (GET) have their own spec, pagination-routes.test.ts; login,
// register, the Google exchange and logout, which set or clear the cookie, are at the end.
// `closed: true` is the one answer delete-account takes for "the account is closed"; the others ignore it
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv('BACKEND_API_URL', 'http://backend:3000');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ ok: true, closed: true }), {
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

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Handler = (request: NextRequest, context: never) => Promise<Response>;

interface RouteCase {
  name: string;
  handler: Handler;
  method: Method;
  /** The path the browser calls. */
  url: string;
  /** The dynamic segment, when the route has one. */
  params?: Record<string, string>;
  /** The backend path (after `/api`) the handler must reach. */
  backendPath: string;
  /** Whether the route needs a signed-in caller. */
  auth: boolean;
  /** A public route whose answer is still about one account, so it is never stored. */
  unstored?: boolean;
}

const publicRoute = (
  method: Method,
  url: string,
  handler: Handler,
  params?: Record<string, string>,
): RouteCase => ({
  name: `${method} ${url}`,
  handler,
  method,
  url,
  ...(params ? { params } : {}),
  backendPath: url.replace(/^\/api/, ''),
  auth: false,
});

const signedInRoute = (
  method: Method,
  url: string,
  handler: Handler,
  params?: Record<string, string>,
): RouteCase => ({ ...publicRoute(method, url, handler, params), auth: true });

const RECORD = '64b7f0000000000000000a01';

const routes: RouteCase[] = [
  publicRoute('GET', '/api/auctions/1444400000001', auctionByCode, { code: '1444400000001' }),
  { ...publicRoute('GET', '/api/search', search), backendPath: '/auctions' },
  publicRoute('GET', '/api/auctions/last-update', lastUpdate),
  publicRoute('GET', '/api/auctions/options/cities', cityOptions),
  publicRoute('GET', '/api/auctions/options/property-types', propertyTypeOptions),
  publicRoute('GET', '/api/auctions/neighborhoods', neighborhoods),
  // SPEC-005 BR-005-28: the BFF grants nothing; the backend decides who may open the link
  signedInRoute('GET', '/api/auctions/1444400000001/matricula-link', matriculaLink, {
    code: '1444400000001',
  }),
  publicRoute('POST', '/api/auth/login', login),
  publicRoute('POST', '/api/auth/google/exchange', googleExchange),
  publicRoute('POST', '/api/auth/google/complete', googleComplete),
  publicRoute('POST', '/api/auth/google/cancel', googleCancel),
  publicRoute('POST', '/api/auth/register', register),
  publicRoute('POST', '/api/auth/reset-password-request', resetPasswordRequest),
  publicRoute('POST', '/api/auth/reset-password', resetPassword),
  publicRoute('POST', '/api/auth/verify-email', verifyEmail),
  signedInRoute('GET', '/api/auth/me', me),
  signedInRoute('POST', '/api/auth/change-password', changePassword),
  signedInRoute('POST', '/api/auth/set-password', setPassword),
  signedInRoute('POST', '/api/auth/resend-verification', resendVerification),
  signedInRoute('GET', '/api/auth/verification-status', verificationStatus),
  signedInRoute('PATCH', '/api/auth/profile', updateProfile),
  signedInRoute('GET', '/api/auth/profile/full', fullProfile),
  signedInRoute('POST', '/api/coupons', createCoupon),
  signedInRoute('POST', '/api/coupons/validate', validateCoupon),
  signedInRoute('PATCH', `/api/coupons/${RECORD}/invalidate`, invalidateCoupon, { id: RECORD }),
  signedInRoute('POST', '/api/favorites', addFavorite),
  signedInRoute('GET', '/api/favorites/codes', favoriteCodes),
  signedInRoute('DELETE', '/api/favorites/1444400000001', deleteFavorite, {
    code: '1444400000001',
  }),
  // SPEC-012: the plans are public; everything about an office's plan needs a session
  publicRoute('GET', '/api/plans', plans),
  signedInRoute('GET', '/api/office/subscription', officeSubscription),
  signedInRoute('POST', '/api/office/subscription/checkout', startCheckout),
  signedInRoute('POST', '/api/office/subscription/change', changePlan),
  signedInRoute('POST', '/api/office/subscription/change-preview', changePreview),
  signedInRoute('POST', '/api/office/subscription/cancel', cancelSubscription),
  signedInRoute('POST', '/api/office/subscription/undo-cancel', undoCancel),
  signedInRoute('POST', '/api/office/subscription/billing-portal', billingPortal),
  signedInRoute(
    'GET',
    '/api/subscriptions/checkout/64b7f0000000000000000a01/status',
    checkoutStatus,
    {
      ref: '64b7f0000000000000000a01',
    },
  ),
  signedInRoute('POST', '/api/reminders', createReminder),
  signedInRoute('GET', '/api/reminders/scheduled/count', scheduledReminderCount),
  signedInRoute('PATCH', `/api/reminders/${RECORD}`, updateReminder, { id: RECORD }),
  signedInRoute('DELETE', `/api/reminders/${RECORD}`, deleteReminder, { id: RECORD }),
  signedInRoute('POST', '/api/saved-filters', createSavedFilter),
  // SPEC-007 BR-007-11: rename
  signedInRoute('PATCH', `/api/saved-filters/${RECORD}`, renameSavedFilter, { id: RECORD }),
  signedInRoute('DELETE', `/api/saved-filters/${RECORD}`, deleteSavedFilter, { id: RECORD }),
  // SPEC-008 BR-008-14: the alert switch of one saved filter
  signedInRoute('PATCH', `/api/saved-filters/${RECORD}/alerts`, setSavedFilterAlerts, {
    id: RECORD,
  }),
  signedInRoute('POST', '/api/support', sendSupport),
  // SPEC-009: the support address is public; everything else needs a session
  publicRoute('GET', '/api/support/contact', supportContact),
  signedInRoute('GET', '/api/support/mine', myRequests),
  signedInRoute('POST', `/api/support/mine/${RECORD}/withdraw-data-access`, withdrawAccess, {
    id: RECORD,
  }),
  signedInRoute('GET', '/api/admin/accounts', searchAccounts),
  signedInRoute('GET', '/api/admin/import-runs', importRuns),
  signedInRoute('GET', `/api/admin/accounts/${RECORD}`, accountRecord, { id: RECORD }),
  signedInRoute('POST', `/api/admin/accounts/${RECORD}/deactivate`, deactivateAccount, {
    id: RECORD,
  }),
  signedInRoute('POST', `/api/admin/accounts/${RECORD}/reactivate`, reactivateAccount, {
    id: RECORD,
  }),
  signedInRoute('POST', `/api/admin/accounts/${RECORD}/close`, closeAccount, { id: RECORD }),
  signedInRoute('GET', '/api/admin/support-requests', supportQueue),
  signedInRoute('GET', `/api/admin/support-requests/${RECORD}`, supportDetail, { id: RECORD }),
  signedInRoute('POST', `/api/admin/support-requests/${RECORD}/close`, closeRequest, {
    id: RECORD,
  }),
  signedInRoute('POST', `/api/admin/support-requests/${RECORD}/grant`, openAccess, {
    id: RECORD,
  }),
  // SPEC-010: the legal texts are public; everything about an account's rights needs a session
  publicRoute('GET', '/api/legal/current', currentLegal),
  signedInRoute('POST', '/api/privacy/accept', acceptTerms),
  signedInRoute('GET', '/api/privacy/acceptances', acceptances),
  signedInRoute('GET', '/api/privacy/whatsapp-consent', whatsappConsent),
  signedInRoute('POST', '/api/privacy/whatsapp-consent', answerWhatsappConsent),
  signedInRoute('GET', '/api/privacy/my-data', myData),
  signedInRoute('POST', '/api/privacy/exports', requestExport),
  signedInRoute('GET', '/api/privacy/exports', listExports),
  signedInRoute('GET', '/api/privacy/exports/64b7f0000000000000000a01/download', downloadExport, {
    id: '64b7f0000000000000000a01',
  }),
  signedInRoute('POST', '/api/privacy/delete-account', deleteAccount),
  // SPEC-008 BR-008-02: the preferences of the signed-in account, read and changed
  signedInRoute('GET', '/api/notifications/preferences', notificationPreferences),
  signedInRoute('PUT', '/api/notifications/preferences', saveNotificationPreferences),
  // SPEC-008 BR-008-12: the unsubscribe page's own calls; the token is the authority, not a session
  { ...publicRoute('POST', '/api/unsubscribe/status', unsubscribeStatus), unstored: true },
  { ...publicRoute('POST', '/api/unsubscribe/confirm', unsubscribeConfirm), unstored: true },
  { ...publicRoute('POST', '/api/unsubscribe/undo', unsubscribeUndo), unstored: true },
];

const hasBody = (method: string) => method !== 'GET' && method !== 'DELETE';

function requestFor(route: RouteCase, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost:3001${route.url}`, {
    method: route.method,
    headers: hasBody(route.method) ? { 'Content-Type': 'application/json', ...headers } : headers,
    ...(hasBody(route.method) ? { body: JSON.stringify({ field: 'value' }) } : {}),
  });
}

const call = (route: RouteCase, request: NextRequest) =>
  route.handler(request, { params: Promise.resolve(route.params ?? {}) } as never);

// a same-site browser request, with the session cookie once signed in
// these set the session cookie and answer with the account
const startsSession = new Set([
  'POST /api/auth/login',
  'POST /api/auth/register',
  'POST /api/auth/google/exchange',
  'POST /api/auth/google/complete',
]);

const signedOut = sameSite;
const signedIn = { ...sameSite, ...sessionCookie('token-a') };

describe.each(routes)('$name', (route) => {
  it('proxies to the matching backend path with the same method and body', async () => {
    const response = await call(route, requestFor(route, signedIn));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, closed: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`http://backend:3000/api${route.backendPath}`);
    expect(init.method).toBe(route.method);
    if (hasBody(route.method)) {
      expect(init.body).toBe(JSON.stringify({ field: 'value' }));
    } else {
      expect(init.body).toBeUndefined();
    }
  });

  if (route.auth) {
    it('builds the Authorization header from the session cookie', async () => {
      await call(route, requestFor(route, signedIn));

      const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
      expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a' });
      expect(init.headers).not.toHaveProperty('Cookie');
    });

    it("ignores the browser's own Authorization header (SC-02)", async () => {
      await call(
        route,
        requestFor(route, { ...signedIn, Authorization: 'Bearer from-the-browser' }),
      );

      const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
      expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a' });
      expect(JSON.stringify(init.headers)).not.toContain('from-the-browser');
    });

    it('does not sign anyone in on an Authorization header alone', async () => {
      const response = await call(
        route,
        requestFor(route, { ...sameSite, Authorization: 'Bearer from-the-browser' }),
      );

      expect(response.status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does not touch the session cookie when the backend says the session is dead (BR-001-18)', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'UNAUTHENTICATED', context: {} }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const response = await call(route, requestFor(route, signedIn));

      expect(response.status).toBe(401);
      expect(response.headers.getSetCookie()).toEqual([]);
    });

    it('answers 401 UNAUTHENTICATED without calling the backend when signed out', async () => {
      const response = await call(route, requestFor(route, signedOut));

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ code: 'UNAUTHENTICATED', context: {} });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  } else {
    it('never forwards the Authorization header or the cookie on a public route', async () => {
      await call(
        route,
        requestFor(route, { ...signedIn, Authorization: 'Bearer from-the-browser' }),
      );

      const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
      expect(init.headers).not.toHaveProperty('Authorization');
      expect(init.headers).not.toHaveProperty('Cookie');
    });
  }

  if (route.method !== 'GET') {
    it('refuses a request from another origin with 403 FORBIDDEN, without calling the backend (SC-02)', async () => {
      const response = await call(
        route,
        requestFor(route, { ...sessionCookie(), Origin: 'https://evil.example' }),
      );

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ code: 'FORBIDDEN', context: {} });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  }

  // SC-33 finding 3: a private answer is never stored; a public one keeps its own caching
  const isPrivate = route.auth || route.unstored === true || startsSession.has(route.name);

  it(`${isPrivate ? 'forbids storing its answers' : 'leaves caching alone'} (success, error and fault)`, async () => {
    const cacheControl = async (
      arrange: () => void,
      headers: Record<string, string> = signedIn,
    ) => {
      arrange();
      const response = await call(route, requestFor(route, headers));
      return response.headers.get('cache-control');
    };
    const expected = isPrivate ? 'no-store' : null;

    expect(await cacheControl(() => undefined)).toBe(expected);
    expect(
      await cacheControl(() =>
        fetchMock.mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 'NOT_FOUND', context: {} }), { status: 404 }),
        ),
      ),
    ).toBe(expected);
    expect(await cacheControl(() => fetchMock.mockRejectedValueOnce(new Error('down')))).toBe(
      expected,
    );
    expect(await cacheControl(() => undefined, signedOut)).toBe(expected);
  });

  it("forwards the caller's X-Forwarded-For chain, validated and unchanged (SC-04)", async () => {
    await call(route, requestFor(route, { ...signedIn, 'X-Forwarded-For': '203.0.113.10' }));

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({ 'X-Forwarded-For': '203.0.113.10' });
  });

  it('forwards no X-Forwarded-For when the chain is absent or has an invalid entry', async () => {
    await call(route, requestFor(route, signedIn));
    await call(route, requestFor(route, { ...signedIn, 'X-Forwarded-For': '203.0.113.10, nope' }));

    for (const [, init] of fetchMock.mock.calls as [string, RequestInit][]) {
      expect(init.headers).not.toHaveProperty('X-Forwarded-For');
    }
  });

  it('forwards the cookie-built Authorization and the X-Forwarded-For chain together, and nothing else', async () => {
    await call(
      route,
      requestFor(route, {
        ...signedIn,
        // other cookies ride along in the same header; none of them may reach the backend
        Cookie: `${signedIn.Cookie}; analytics=secret`,
        'X-Forwarded-For': '203.0.113.10',
        Authorization: 'Bearer from-the-browser',
        'X-Real-IP': '198.51.100.1',
        Forwarded: 'for=198.51.100.1',
      }),
    );

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({ 'X-Forwarded-For': '203.0.113.10' });
    if (route.auth) expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a' });
    const names = Object.keys(init.headers as object).map((name) => name.toLowerCase());
    expect(
      names.filter((name) => !['authorization', 'content-type', 'x-forwarded-for'].includes(name)),
    ).toEqual([]);
    expect(JSON.stringify(init.headers)).not.toMatch(/secret|from-the-browser/);
  });

  it("passes the backend's error body and status through untouched (AR-38)", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'NOT_FOUND', context: { what: 'x' } }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const response = await call(route, requestFor(route, signedIn));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: 'NOT_FOUND', context: { what: 'x' } });
  });

  it('answers 502 BACKEND_UNAVAILABLE when the backend cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    const response = await call(route, requestFor(route, signedIn));

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ code: 'BACKEND_UNAVAILABLE', context: {} });
  });
});

describe('dynamic segments', () => {
  it('DELETE /api/favorites/[code] encodes the code into its own backend path segment', async () => {
    const request = new NextRequest('http://localhost:3001/api/x', {
      method: 'DELETE',
      headers: signedIn,
    });

    await deleteFavorite(request, { params: Promise.resolve({ code: 'a?b' }) });

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('http://backend:3000/api/favorites/a%3Fb');
  });
});

describe('the routes about one reminder or coupon take only a real id (AR-14)', () => {
  const recordRoutes = [
    ['PATCH /api/reminders/[id]', updateReminder, 'PATCH'],
    ['DELETE /api/reminders/[id]', deleteReminder, 'DELETE'],
    ['PATCH /api/coupons/[id]/invalidate', invalidateCoupon, 'PATCH'],
  ] as const;

  const recordRequest = (method: string, headers: Record<string, string>) =>
    new NextRequest('http://localhost:3001/api/x', {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      ...(method === 'PATCH' ? { body: '{}' } : {}),
    });

  describe.each(recordRoutes)('%s', (_name, handler, method) => {
    it.each(['not-an-id', 'r1', `${RECORD}0`, RECORD.toUpperCase()])(
      'answers NOT_FOUND to the id %s without calling the backend',
      async (id) => {
        const response = await (handler as Handler)(recordRequest(method, signedIn), {
          params: Promise.resolve({ id }),
        } as never);

        expect(response.status).toBe(404);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await response.json()).toEqual({ code: 'NOT_FOUND', context: {} });
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it('checks the origin first: a request from another site is refused before the id is read', async () => {
      const response = await (handler as Handler)(
        recordRequest(method, { ...signedIn, Origin: 'https://other.example' }),
        { params: Promise.resolve({ id: 'not-an-id' }) } as never,
      );

      expect(response.status).toBe(403);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('DELETE of a reminder hands the backend 204 to the browser with no body', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const response = await deleteReminder(recordRequest('DELETE', signedIn), {
      params: Promise.resolve({ id: RECORD }),
    });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('SPEC-007: removing a favorite takes only a code that is one path segment (AR-14)', () => {
  const favoriteRequest = (headers: Record<string, string>) =>
    new NextRequest('http://localhost:3001/api/favorites/x', { method: 'DELETE', headers });
  const remove = (code: string, headers: Record<string, string> = signedIn) =>
    deleteFavorite(favoriteRequest(headers), { params: Promise.resolve({ code }) });

  it.each(['', '.', '..', 'a/b', 'a\\b', '1'.repeat(41)])(
    'answers NOT_FOUND to the code "%s" without calling the backend',
    async (code) => {
      const response = await remove(code);

      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ code: 'NOT_FOUND', context: {} });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  // the codes the seeds and the backend's own tests store; the backend takes up to 40 characters
  it.each([
    '1444400000001',
    '9000000000011',
    '8787708003668',
    'A1',
    'A4-unavailable',
    '1'.repeat(40),
  ])('hands the code %s to the backend', async (code) => {
    const response = await remove(code);

    expect(response.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`http://backend:3000/api/favorites/${code}`);
    expect(init.method).toBe('DELETE');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a' });
  });

  it('checks the origin first: a request from another site is refused before the code is read', async () => {
    const response = await remove('..', { ...signedIn, Origin: 'https://other.example' });

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hands the backend 204 to the browser with no body', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const response = await remove('1444400000001');

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('SPEC-008: the alert switch route takes only a real id (AR-14)', () => {
  const alertsRequest = (headers: Record<string, string>) =>
    new NextRequest('http://localhost:3001/api/saved-filters/x/alerts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ enabled: true }),
    });

  it.each(['not-an-id', 'f1', `${RECORD}0`, RECORD.toUpperCase()])(
    'answers NOT_FOUND to the id %s without calling the backend',
    async (id) => {
      const response = await setSavedFilterAlerts(alertsRequest(signedIn), {
        params: Promise.resolve({ id }),
      });

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ code: 'NOT_FOUND', context: {} });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('reaches the backend with the Bearer token for a real id', async () => {
    const response = await setSavedFilterAlerts(alertsRequest(signedIn), {
      params: Promise.resolve({ id: RECORD }),
    });

    expect(response.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`http://backend:3000/api/saved-filters/${RECORD}/alerts`);
    expect(init.method).toBe('PATCH');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a' });
    expect(init.body).toBe(JSON.stringify({ enabled: true }));
  });

  it('checks the origin first: a request from another site is refused before the id is read', async () => {
    const response = await setSavedFilterAlerts(
      alertsRequest({ ...signedIn, Origin: 'https://other.example' }),
      { params: Promise.resolve({ id: 'not-an-id' }) },
    );

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('SPEC-007: rename and delete of a saved filter take only a real id (AR-14)', () => {
  const filterRoutes = [
    ['PATCH', renameSavedFilter],
    ['DELETE', deleteSavedFilter],
  ] as const;

  const filterRequest = (method: string, headers: Record<string, string>) =>
    new NextRequest('http://localhost:3001/api/saved-filters/x', {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      ...(method === 'PATCH' ? { body: JSON.stringify({ name: 'Casas' }) } : {}),
    });

  describe.each(filterRoutes)('%s', (method, handler) => {
    it.each(['not-an-id', 'f1', `${RECORD}0`, RECORD.toUpperCase()])(
      'answers NOT_FOUND to the id %s without calling the backend',
      async (id) => {
        const response = await handler(filterRequest(method, signedIn), {
          params: Promise.resolve({ id }),
        });

        expect(response.status).toBe(404);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await response.json()).toEqual({ code: 'NOT_FOUND', context: {} });
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it('checks the origin first: a request from another site is refused before the id is read', async () => {
      const response = await handler(
        filterRequest(method, { ...signedIn, Origin: 'https://other.example' }),
        { params: Promise.resolve({ id: 'not-an-id' }) },
      );

      expect(response.status).toBe(403);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('DELETE hands the backend 204 to the browser with no body', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const response = await deleteSavedFilter(filterRequest('DELETE', signedIn), {
      params: Promise.resolve({ id: RECORD }),
    });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('SPEC-009: the routes about one record take only a real id (AR-14)', () => {
  const recordRoutes = [
    ['withdraw-data-access', withdrawAccess, 'POST'],
    ['account record', accountRecord, 'GET'],
    ['deactivate', deactivateAccount, 'POST'],
    ['reactivate', reactivateAccount, 'POST'],
    ['close account', closeAccount, 'POST'],
    ['support request', supportDetail, 'GET'],
    ['close', closeRequest, 'POST'],
    ['grant', openAccess, 'POST'],
  ] as const;

  it.each(recordRoutes)(
    '%s answers NOT_FOUND to anything else, without calling the backend',
    async (_name, handler, method) => {
      for (const id of ['..', '../me', 'a/b', 'x', `${RECORD}0`, RECORD.toUpperCase()]) {
        const request = new NextRequest('http://localhost:3001/api/x', {
          method,
          headers: signedIn,
        });
        const response = await (handler as Handler)(request, {
          params: Promise.resolve({ id }),
        } as never);

        expect(response.status).toBe(404);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await response.json()).toEqual({ code: 'NOT_FOUND', context: {} });
      }
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('BR-009-13: the search forwards q, page and pageSize and drops anything else', async () => {
    await searchAccounts(
      new NextRequest(
        'http://localhost:3001/api/admin/accounts?q=ana%40exemplo.test&page=2&pageSize=20&role=admin',
        { headers: signedIn },
      ),
    );

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'http://backend:3000/api/admin/accounts?q=ana%40exemplo.test&page=2&pageSize=20',
    );
  });

  it('BR-009-12: the queue forwards status, page and pageSize only', async () => {
    await supportQueue(
      new NextRequest(
        'http://localhost:3001/api/admin/support-requests?status=open&page=1&pageSize=20&userId=x',
        { headers: signedIn },
      ),
    );

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'http://backend:3000/api/admin/support-requests?status=open&page=1&pageSize=20',
    );
  });
});

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const post = (url: string, headers: Record<string, string>, body: unknown = {}) =>
  new NextRequest(`http://localhost:3001${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

const setCookies = (response: Response) => response.headers.getSetCookie();

describe('the routes that start the session (SC-02, BR-001-17)', () => {
  it.each([
    ['login', login, '/api/auth/login', '/auth/login'],
    ['register', register, '/api/auth/register', '/auth/register'],
    ['Google exchange', googleExchange, '/api/auth/google/exchange', '/auth/google/exchange'],
    ['Google complete', googleComplete, '/api/auth/google/complete', '/auth/google/complete'],
  ] as const)(
    '%s sets the httpOnly cookie from the backend token and answers without the token',
    async (_name, handler, url, backendPath) => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ status: 'signed_in', accessToken: 'jwt-secret', user: { _id: 'u1' } }, 201),
      );

      const response = await handler(post(url, sameSite, { email: 'a@b.c' }));

      expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`http://backend:3000/api${backendPath}`);
      expect(response.status).toBe(201);
      const text = await response.text();
      expect(text).not.toContain('jwt-secret');
      expect(text).not.toContain('accessToken');
      expect(JSON.parse(text)).toEqual({ status: 'signed_in', user: { _id: 'u1' } });
      const [cookie] = setCookies(response);
      expect(cookie).toContain(`${PLAIN_SESSION_COOKIE}=jwt-secret`);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=lax/i);
    },
  );

  it('the Google exchange sets no cookie when the terms are still to be accepted', async () => {
    const body = { status: 'terms_required', email: 'a@b.c', name: 'A' };
    fetchMock.mockResolvedValueOnce(jsonResponse(body));

    const response = await googleExchange(
      post('/api/auth/google/exchange', sameSite, { code: 'c' }),
    );

    expect(await response.json()).toEqual(body);
    expect(setCookies(response)).toEqual([]);
  });

  it('login passes a refusal through and sets no cookie', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ code: 'INVALID_CREDENTIALS', context: {} }, 401),
    );

    const response = await login(post('/api/auth/login', sameSite));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: 'INVALID_CREDENTIALS', context: {} });
    expect(setCookies(response)).toEqual([]);
  });
});

describe('POST /api/auth/logout (BR-001-18, SC-02)', () => {
  const logoutRequest = (headers: Record<string, string>) => post('/api/auth/logout', headers);

  it('ends the session on the backend with the cookie token and clears the cookie', async () => {
    const response = await logout(logoutRequest(signedIn));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://backend:3000/api/auth/logout');
    expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer token-a' } });
    expect(response.status).toBe(204);
    expect(setCookies(response).join(';')).toMatch(
      new RegExp(`${PLAIN_SESSION_COOKIE}=;.*Max-Age=0`, 'i'),
    );
  });

  it('clears the cookie without calling the backend when there is none', async () => {
    const response = await logout(logoutRequest(sameSite));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.status).toBe(204);
    expect(setCookies(response)).toHaveLength(1);
  });

  it('clears the cookie even when the backend cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    const response = await logout(logoutRequest(signedIn));

    expect(response.status).toBe(204);
    expect(setCookies(response).join(';')).toMatch(/Max-Age=0/i);
  });

  it('clears the cookie even when the backend refuses the token', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ code: 'UNAUTHENTICATED', context: {} }, 401));

    const response = await logout(logoutRequest(signedIn));

    expect(response.status).toBe(204);
    expect(setCookies(response).join(';')).toMatch(/Max-Age=0/i);
  });

  it('is refused from another origin, and keeps the cookie and the session', async () => {
    const response = await logout(
      logoutRequest({ ...sessionCookie(), Origin: 'https://evil.example' }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: 'FORBIDDEN', context: {} });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(setCookies(response)).toEqual([]);
  });
});

// SPEC-012: the ref of the checkout status route goes into the backend path, so only the shape of a
// real one (24 hex characters) is proxied; everything else is the backend's own NOT_FOUND, answered
// here with no backend call.
describe('GET /api/subscriptions/checkout/[ref]/status refuses a ref that is not a checkout ref', () => {
  it.each([
    ['..'],
    ['.'],
    ['%2e%2e'],
    ['%2E%2E%2Fadmin'],
    [''],
    ['a'.repeat(65)],
    ['64b7f0000000000000000a0'],
    ['64b7f0000000000000000a011'],
    ['a/b'],
    ['64B7F0000000000000000A01'],
    ['64b7f0000000000000000a0g'],
    ['..%2f..%2fauth%2fme'],
  ])('answers 404 NOT_FOUND for %j without calling the backend', async (ref) => {
    const response = await checkoutStatus(
      new NextRequest('http://localhost:3001/api/subscriptions/checkout/x/status', {
        headers: signedIn,
      }),
      { params: Promise.resolve({ ref }) } as never,
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: 'NOT_FOUND', context: {} });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// SPEC-010 BR-010-11: the export id goes into the backend path, so only the shape of a real one (24
// hex characters) is proxied; everything else is the backend's own NOT_FOUND, answered here with no
// backend call.
describe('GET /api/privacy/exports/[id]/download refuses an id that is not an ObjectId', () => {
  it.each([
    ['..'],
    ['.'],
    ['%2e%2e'],
    ['%2E%2E%2Fadmin'],
    [''],
    ['a'.repeat(65)],
    ['64b7f0000000000000000a0'],
    ['64b7f0000000000000000a011'],
    ['a/b'],
    ['64B7F0000000000000000A01'],
    ['..%2f..%2fauth%2fme'],
  ])('answers 404 NOT_FOUND for %j without calling the backend', async (id) => {
    const response = await downloadExport(
      new NextRequest('http://localhost:3001/api/privacy/exports/x/download', {
        headers: signedIn,
      }),
      { params: Promise.resolve({ id }) } as never,
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: 'NOT_FOUND', context: {} });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hands the 60-second link to the browser as JSON, and never follows it itself', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ url: 'https://files.example.test/x?sig=1', expiresInSeconds: 60 }),
    );

    const response = await downloadExport(
      new NextRequest('http://localhost:3001/api/privacy/exports/x/download', {
        headers: signedIn,
      }),
      { params: Promise.resolve({ id: '64b7f0000000000000000a01' }) } as never,
    );

    expect(await response.json()).toEqual({
      url: 'https://files.example.test/x?sig=1',
      expiresInSeconds: 60,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/privacy/delete-account (BR-010-13, BR-010-14, SC-02)', () => {
  const closeRequest = (headers: Record<string, string>, body: unknown = { confirm: true }) =>
    post('/api/privacy/delete-account', headers, body);

  it('clears the session cookie with the answer that says the account is closed', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ closed: true }));

    const response = await deleteAccount(closeRequest(signedIn, { password: 'p', confirm: true }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ closed: true });
    expect(setCookies(response).join(';')).toMatch(
      new RegExp(`${PLAIN_SESSION_COOKIE}=;.*Max-Age=0`, 'i'),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://backend:3000/api/privacy/delete-account');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a' });
    expect(init.body).toBe(JSON.stringify({ password: 'p', confirm: true }));
  });

  it.each([
    ['a wrong password', 'CURRENT_PASSWORD_INCORRECT', 401],
    ['too many attempts', 'TOO_MANY_ATTEMPTS', 429],
    ['a stale Google code', 'INVALID_GOOGLE_CODE', 400],
    ['an account with no way to prove it', 'REAUTHENTICATION_UNAVAILABLE', 409],
  ])('keeps the session cookie on a refusal: %s', async (_label, code, status) => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ code, context: {} }, status));

    const response = await deleteAccount(closeRequest(signedIn));

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ code, context: {} });
    expect(setCookies(response)).toEqual([]);
  });

  it.each([
    [
      '200 with an HTML page',
      new Response('<html>gateway</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    ],
    ['200 with {}', jsonResponse({})],
    ['200 with closed: false', jsonResponse({ closed: false })],
    ['200 with closed as text', jsonResponse({ closed: 'true' })],
    ['200 with null', jsonResponse(null)],
    ['204 with no body', new Response(null, { status: 204 })],
    ['201 with the right body', jsonResponse({ closed: true }, 201)],
  ])(
    'answers 502 and keeps the cookie for %s: nothing says the account was closed',
    async (_label, answer) => {
      fetchMock.mockResolvedValueOnce(answer);

      const response = await deleteAccount(closeRequest(signedIn));

      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ code: 'BACKEND_UNAVAILABLE', context: {} });
      expect(setCookies(response)).toEqual([]);
    },
  );

  it('keeps the cookie when the backend cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    const response = await deleteAccount(closeRequest(signedIn));

    expect(response.status).toBe(502);
    expect(setCookies(response)).toEqual([]);
  });

  it('is refused from another origin and keeps the cookie (SC-02)', async () => {
    const response = await deleteAccount(
      closeRequest({ ...sessionCookie(), Origin: 'https://evil.example' }),
    );

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(setCookies(response)).toEqual([]);
  });
});
