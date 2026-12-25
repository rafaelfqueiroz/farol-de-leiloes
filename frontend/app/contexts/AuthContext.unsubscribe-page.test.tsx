// SPEC-008 BR-008-12, SPEC-009 BR-009-20: the public unsubscribe page is never left, not even when
// the session of its visitor is refused because the account was deactivated.
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEACTIVATED_SIGN_IN_PATH } from '@/lib/deactivated-session';
import { AuthProvider, useAuth } from './AuthContext';

vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

const meBody = {
  userId: 'u1',
  email: 'a@b.com',
  name: 'A',
  providers: ['local'],
  role: 'free',
  emailVerified: true,
};

afterEach(() => vi.unstubAllGlobals());

/** Signed in on `pathname`, then the next lookup is refused: the account was deactivated. */
async function refusedOn(pathname: string, hash = '') {
  const replace = vi.fn();
  vi.stubGlobal('location', { pathname, search: '', hash, replace });
  let deactivated = false;
  const fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/auth/logout') return new Response(null, { status: 204 });
    if (url !== '/api/auth/me') throw new Error(`unexpected request ${url}`);
    return deactivated
      ? new Response(
          JSON.stringify({
            code: 'UNAUTHENTICATED',
            context: { reason: 'ACCOUNT_DEACTIVATED' },
          }),
          { status: 401 },
        )
      : new Response(JSON.stringify(meBody), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

  deactivated = true;
  await act(() => result.current.refreshUser());
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/auth/logout')).toBe(true),
  );
  return { result, replace };
}

describe('a refused deactivated session', () => {
  it('ends on the unsubscribe page without leaving it', async () => {
    const { result, replace } = await refusedOn('/avisos/cancelar', `#${'t'.repeat(56)}`);

    await waitFor(() => expect(result.current.user).toBeNull());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(replace).not.toHaveBeenCalled();
  });

  it('leaves any other page for the sign-in page', async () => {
    const { replace } = await refusedOn('/favoritos');

    await waitFor(() => expect(replace).toHaveBeenCalledWith(DEACTIVATED_SIGN_IN_PATH));
  });
});
