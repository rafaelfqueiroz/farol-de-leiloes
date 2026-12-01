import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberEmailLinkReturn } from '@/lib/email-link-return';
import { AuthProvider, useAuth } from './AuthContext';

// SC-02, BR-001-04, BR-005-03: the page kept for the e-mail confirmation link belongs to the
// session that kept it; it does not outlive sign-out nor pass to another account. A re-check of
// the confirmation never writes an answer back into a session that has ended.
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;
const KEY = 'farol.emailLinkReturn';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const me = {
  userId: 'a1',
  email: 'a@b.com',
  name: 'A',
  providers: ['local'],
  role: 'free',
  emailVerified: false,
};

function held() {
  let release!: (response: Response) => void;
  const answer = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { answer, release };
}

function stubApi(routes: Record<string, () => Response | Promise<Response>>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const route = routes[url];
      if (!route) throw new Error(`unexpected request ${url}`);
      return route();
    }),
  );
}

async function signedIn(routes: Record<string, () => Response | Promise<Response>>) {
  stubApi({ '/api/auth/me': () => json(me), ...routes });
  const hook = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(hook.result.current.isAuthenticated).toBe(true));
  return hook;
}

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('AuthProvider and the e-mail link return page', () => {
  it('forgets the kept page on sign-out', async () => {
    const { result } = await signedIn({ '/api/auth/logout': () => json({}) });
    rememberEmailLinkReturn('/leilao/123');
    expect(window.localStorage.getItem(KEY)).not.toBeNull();

    await act(() => result.current.logout());

    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('forgets the kept page on sign-out even when the BFF call fails', async () => {
    const { result } = await signedIn({
      '/api/auth/logout': () => {
        throw new Error('unreachable');
      },
    });
    rememberEmailLinkReturn('/leilao/123');

    await act(() => result.current.logout());

    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('forgets the kept page when someone signs in', async () => {
    stubApi({
      '/api/auth/me': () => json({ code: 'UNAUTHENTICATED', context: {} }, 401),
      '/api/auth/login': () => json({ user: { _id: 'a2', email: 'x@b.com' } }, 201),
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    rememberEmailLinkReturn('/leilao/123');

    await act(() => result.current.login('x@b.com', 'secret1'));

    expect(window.localStorage.getItem(KEY)).toBeNull();
  });
});

describe('AuthProvider.checkVerificationStatus', () => {
  it('flips emailVerified when the re-check answers for the same session', async () => {
    const { result } = await signedIn({
      '/api/auth/verification-status': () => json({ emailVerified: true, providers: ['local'] }),
    });

    await act(() => result.current.checkVerificationStatus());

    expect(result.current.user).toMatchObject({ _id: 'a1', emailVerified: true });
  });

  it('does not bring the user back when the session ended while it was asking', async () => {
    const slow = held();
    const { result } = await signedIn({
      '/api/auth/verification-status': () => slow.answer,
      '/api/auth/logout': () => json({}),
    });

    let check!: Promise<void>;
    act(() => {
      check = result.current.checkVerificationStatus();
    });
    await act(() => result.current.logout());
    expect(result.current.user).toBeNull();

    await act(async () => {
      slow.release(json({ emailVerified: true, providers: ['local'] }));
      await check;
    });

    expect(result.current.user).toBeNull();
  });
});
