import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetSearch, lastSearchOf, rememberSearch } from '@/app/components/admin/last-search';
import { apiFetch } from '@/lib/api-client';
import { AuthProvider, useAuth } from './AuthContext';

// The session lifecycle of AuthProvider (SC-02): the session is a cookie the browser sends by
// itself, so "signed in" is whatever GET /api/auth/me answers; signing out and the
// email-verification calls follow. The error codes of login/register/resend are in AuthContext.test.tsx.
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));
const leave = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/lib/deactivated-session', () => ({ goToDeactivatedSignIn: leave }));

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

const meBody = {
  userId: 'u1',
  email: 'a@b.com',
  name: 'A',
  providers: ['local'],
  role: 'free',
  emailVerified: false,
};

type Answer = { status: number; body: unknown };

/** Stubs fetch with one answer per URL; a URL with no answer is a test bug and throws. */
function stubApi(answers: Record<string, Answer>) {
  const fetchMock = vi.fn(async (url: string) => {
    const answer = answers[url];
    if (!answer) throw new Error(`unexpected request ${url}`);
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const signedInWith = (extra: Record<string, Answer> = {}) =>
  stubApi({ '/api/auth/me': { status: 200, body: meBody }, ...extra });

const unauthenticated: Answer = { status: 401, body: { code: 'UNAUTHENTICATED', context: {} } };

afterEach(() => vi.unstubAllGlobals());

async function rejectionOf(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}

describe('AuthProvider session', () => {
  it('finishes loading signed out when /api/auth/me says nobody is signed in', async () => {
    const fetchMock = stubApi({ '/api/auth/me': unauthenticated });
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({
      user: null,
      isAuthenticated: false,
      emailVerified: false,
      role: 'free',
      hasSubscription: false,
    });
  });

  it('asks /api/auth/me with the session cookie and no Authorization header', async () => {
    const fetchMock = signedInWith();
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', { credentials: 'same-origin' });
    expect(result.current.user).toMatchObject({ _id: 'u1', email: 'a@b.com' });
  });

  it('keeps no token anywhere in the browser', async () => {
    signedInWith();
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('stays signed out when the API cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.isAuthenticated).toBe(false);
  });

  it('signs the user out when any call learns the session ended (401 UNAUTHENTICATED)', async () => {
    stubApi({
      '/api/auth/me': { status: 200, body: meBody },
      '/api/auth/verification-status': unauthenticated,
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(() => result.current.checkVerificationStatus());

    expect(result.current.user).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
  });

  it('keeps the user when the API only has a hiccup (a 500 on /api/auth/me)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(meBody), { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(() => result.current.refreshUser());

    expect(result.current.isAuthenticated).toBe(true);
  });

  it('refreshUser reads the account again', async () => {
    const fetchMock = signedInWith();
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(() => result.current.refreshUser());

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the user from a successful registration, with no token in the answer or the browser', async () => {
    const fetchMock = stubApi({
      '/api/auth/register': { status: 201, body: { user: { _id: 'u2' } } },
    });
    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(() =>
      result.current.register('a@b.com', 'secret1', 'A', {
        termsVersion: '0.2',
        privacyVersion: '0.2',
        whatsappConsent: false,
      }),
    );

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/register', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'a@b.com',
        password: 'secret1',
        name: 'A',
        acceptTerms: true,
        termsVersion: '0.2',
        privacyVersion: '0.2',
        whatsappConsent: false,
      }),
    });
    expect(window.localStorage.length).toBe(0);
    expect(result.current.user).toMatchObject({ _id: 'u2' });
  });
});

describe('AuthProvider logout', () => {
  it('tells the API (the BFF clears the cookie), then clears the user', async () => {
    const fetchMock = signedInWith({ '/api/auth/logout': { status: 200, body: {} } });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(() => result.current.logout());

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    expect(result.current.user).toBeNull();
  });

  it('signs out locally even when the API call fails', async () => {
    signedInWith();
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    // /api/auth/logout has no stubbed answer, so the stub throws like an unreachable API
    await act(() => result.current.logout());

    expect(result.current.isAuthenticated).toBe(false);
  });

  it('is signed out afterwards even when the session was already gone', async () => {
    stubApi({ '/api/auth/me': unauthenticated, '/api/auth/logout': { status: 204, body: null } });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(() => result.current.logout());

    expect(result.current.user).toBeNull();
  });
});

describe('AuthProvider signedOutByChoice (SPEC-008 #8, code review P3-1)', () => {
  const me = { '/api/auth/me': { status: 200, body: meBody } };

  it('is false for a visitor and for a session that ended by itself', async () => {
    stubApi({
      ...me,
      '/api/auth/verification-status': unauthenticated,
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));
    expect(result.current.signedOutByChoice).toBe(false);

    await act(() => result.current.checkVerificationStatus());

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.signedOutByChoice).toBe(false);
  });

  it('is true once the person signs out, and false again after the next sign-in', async () => {
    stubApi({
      ...me,
      '/api/auth/logout': { status: 200, body: {} },
      '/api/auth/login': { status: 200, body: { user: { ...meBody, _id: 'u1' } } },
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(() => result.current.logout());
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.signedOutByChoice).toBe(true);

    await act(() => result.current.login('a@b.com', 'x'));
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.signedOutByChoice).toBe(false);
  });
});

describe('AuthProvider email verification', () => {
  it('asks the API to resend the verification email with the session cookie', async () => {
    const fetchMock = signedInWith({ '/api/auth/resend-verification': { status: 200, body: {} } });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(() => result.current.resendVerificationEmail());

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/resend-verification', {
      method: 'POST',
      credentials: 'same-origin',
    });
  });

  it('rejects a refused resend with the code the API answered with', async () => {
    signedInWith({
      '/api/auth/resend-verification': {
        status: 429,
        body: { code: 'TOO_MANY_REQUESTS', context: {} },
      },
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    const error = await act(() => rejectionOf(result.current.resendVerificationEmail()));

    expect(error).toMatchObject({ code: 'TOO_MANY_REQUESTS', status: 429 });
  });

  it('adopts the verified flag and providers the API reports', async () => {
    const fetchMock = signedInWith({
      '/api/auth/verification-status': {
        status: 200,
        body: { emailVerified: true, providers: ['local', 'google'] },
      },
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));
    expect(result.current.emailVerified).toBe(false);

    await act(() => result.current.checkVerificationStatus());

    expect(result.current.emailVerified).toBe(true);
    expect(result.current.user?.providers).toEqual(['local', 'google']);
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/verification-status', {
      credentials: 'same-origin',
    });
  });

  it('keeps the same user object when nothing changed', async () => {
    signedInWith({
      '/api/auth/verification-status': {
        status: 200,
        body: { emailVerified: false, providers: ['local'] },
      },
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));
    const before = result.current.user;

    await act(() => result.current.checkVerificationStatus());

    expect(result.current.user).toBe(before);
  });

  it('leaves the user as is when the API refuses the status call', async () => {
    signedInWith({ '/api/auth/verification-status': { status: 500, body: {} } });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));
    const before = result.current.user;

    await act(() => result.current.checkVerificationStatus());

    expect(result.current.user).toBe(before);
  });
});

describe('useAuth', () => {
  it('throws outside an AuthProvider', () => {
    // React reports the throw on the console even though the test expects it
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => renderHook(() => useAuth())).toThrow(
      'useAuth must be used within an AuthProvider',
    );

    spy.mockRestore();
  });
});

describe('SPEC-009 BR-009-20: the account was deactivated during the session', () => {
  const deactivated: Answer = {
    status: 401,
    body: { code: 'UNAUTHENTICATED', context: { reason: 'ACCOUNT_DEACTIVATED' } },
  };

  it('clears the cookie and leaves for the sign-in page that says so', async () => {
    const fetchMock = stubApi({
      '/api/auth/me': deactivated,
      '/api/auth/logout': { status: 200, body: {} },
    });
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
    // the browser is leaving: nothing becomes usable again before the new page loads
    expect(result.current.loading).toBe(true);

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    expect(result.current.user).toBeNull();
    expect(result.current.sessionLookupFailed).toBe(false);
  });

  it('still leaves when the cookie could not be cleared', async () => {
    leave.mockClear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/logout') throw new TypeError('fetch failed');
        return new Response(JSON.stringify(deactivated.body), { status: 401 });
      }),
    );
    renderHook(() => useAuth(), { wrapper });

    await waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
  });
});

describe('a session that cannot be checked (SPEC-009 frame "Falha ao verificar a conta")', () => {
  it.each([
    ['a nobody-is-signed-in answer', unauthenticated, false],
    ['a server failure', { status: 502, body: { code: 'BACKEND_UNAVAILABLE', context: {} } }, true],
  ])('says whether it failed: %s', async (_label, answerOfMe, failed) => {
    stubApi({ '/api/auth/me': answerOfMe });
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.sessionLookupFailed).toBe(failed);
  });

  it('is a failure when the network is down, and recovers on the next lookup', async () => {
    const fetchMock = vi.fn(async (): Promise<Response> => {
      throw new TypeError('fetch failed');
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.sessionLookupFailed).toBe(true));

    fetchMock.mockResolvedValue(new Response(JSON.stringify(meBody), { status: 200 }));
    await act(() => result.current.loadUser());

    expect(result.current.sessionLookupFailed).toBe(false);
    expect(result.current.isAuthenticated).toBe(true);
  });
});

describe('SC-33 finding 2: a late refusal of account A never ends account B’s session (SC-02)', () => {
  const refused = () =>
    new Response(
      JSON.stringify({ code: 'UNAUTHENTICATED', context: { reason: 'ACCOUNT_DEACTIVATED' } }),
      { status: 401 },
    );
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  /** Signed in as A; then `after` is what GET /api/auth/me answers once a data call is refused. */
  async function refusedDataCall(after: () => Response) {
    let me = () => json(meBody);
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/auth/me') return me();
      if (url === '/api/auth/logout') return new Response(null, { status: 204 });
      if (url === '/api/favorites/codes') return refused();
      throw new Error(`unexpected request ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    leave.mockClear();
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));
    me = after;

    await act(async () => {
      await apiFetch('/api/favorites/codes');
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const loggedOut = fetchMock.mock.calls.some(([url]) => url === '/api/auth/logout');
    return { result, loggedOut };
  }

  it('leaves B signed in when the cookie is B’s by now', async () => {
    const { result, loggedOut } = await refusedDataCall(() =>
      json({ ...meBody, userId: 'u2', email: 'b@b.com' }),
    );

    await waitFor(() => expect(result.current.user?._id).toBe('u2'));
    expect(loggedOut).toBe(false);
    expect(leave).not.toHaveBeenCalled();
  });

  it('clears nothing when there is no session left, and signs out in the interface', async () => {
    const { result, loggedOut } = await refusedDataCall(() =>
      json({ code: 'UNAUTHENTICATED', context: {} }, 401),
    );

    await waitFor(() => expect(result.current.user).toBeNull());
    expect(loggedOut).toBe(false);
    expect(leave).not.toHaveBeenCalled();
  });

  it('clears nothing when it cannot be told whose cookie it is', async () => {
    const { loggedOut } = await refusedDataCall(() => {
      throw new TypeError('fetch failed');
    });

    expect(loggedOut).toBe(false);
    expect(leave).not.toHaveBeenCalled();
  });

  it('lets no sign-in start while the sign-out of the refused session is under way', async () => {
    let finishLogout!: () => void;
    const order: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        order.push(url);
        // the new session answers for itself once it has started
        if (url === '/api/auth/me') {
          return order.includes('/api/auth/login') ? json(meBody) : refused();
        }
        if (url === '/api/auth/logout') {
          await new Promise<void>((resolve) => (finishLogout = resolve));
          order.push('logout done');
          return new Response(null, { status: 204 });
        }
        return json({ user: { ...meBody, _id: 'u2' } });
      }),
    );
    // already on the page of the notice: nothing navigates
    leave.mockReturnValue(false);
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(order).toContain('/api/auth/logout'));

    // the sign-in button waits too
    expect(result.current.loading).toBe(true);
    let signingIn!: Promise<void>;
    await act(async () => {
      signingIn = result.current.login('b@b.com', 'secret1');
      await Promise.resolve();
    });
    expect(order).not.toContain('/api/auth/login');

    await act(async () => {
      finishLogout();
      await signingIn;
    });

    expect(order.indexOf('/api/auth/login')).toBeGreaterThan(order.indexOf('logout done'));
    expect(result.current.loading).toBe(false);
    leave.mockReturnValue(true);
  });
});

describe('SC-33 finding 4: search terms do not outlive the session (SC-15)', () => {
  const search = { adminId: 'u1', terms: 'maria ficticia', page: 1 };

  async function signedIn(extra: Record<string, Answer> = {}) {
    forgetSearch();
    const fetchMock = signedInWith(extra);
    const rendered = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(rendered.result.current.isAuthenticated).toBe(true));
    rememberSearch(search);
    return { ...rendered, fetchMock };
  }

  it('forgets them on sign-out', async () => {
    const { result } = await signedIn({ '/api/auth/logout': { status: 200, body: {} } });

    await act(() => result.current.logout());

    expect(lastSearchOf('u1')).toBeNull();
  });

  it('forgets them when the session ends', async () => {
    const { result } = await signedIn({ '/api/favorites/codes': unauthenticated });

    await act(async () => {
      await apiFetch('/api/favorites/codes');
    });

    await waitFor(() => expect(result.current.user).toBeNull());
    expect(lastSearchOf('u1')).toBeNull();
  });

  it('keeps them while the same account stays signed in', async () => {
    const { result } = await signedIn();

    await act(() => result.current.loadUser());

    expect(lastSearchOf('u1')).toEqual(search);
  });
});
