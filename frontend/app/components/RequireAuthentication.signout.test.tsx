import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentLegalResponse } from '@/test/legal-fixtures';
import { renderWithProviders as render } from '@/test/render';
import TermsReacceptanceDialog from './account/TermsReacceptanceDialog';
import WhatsappPromptDialog from './account/WhatsappPromptDialog';
import RequireAuthentication from './RequireAuthentication';

// SPEC-008 #8 (code review P3-1): "Sair da conta" in the two consent dialogs (root layout) signs
// out AND goes to /login, while the guard of the page behind them also sees the user go. The
// guard carries the page as `next` for a session that ended or a visitor, never for a person who
// chose to sign out: whoever signs in next, maybe someone else on the machine, must not be sent
// to that page. AuthContext is a small store here, with the same sign-out it does (`user` gone and
// the explicit-sign-out flag set together).
const env = vi.hoisted(() => {
  type Snapshot = { loading: boolean; isAuthenticated: boolean; signedOutByChoice: boolean };
  let snapshot: Snapshot = { loading: false, isAuthenticated: true, signedOutByChoice: false };
  const listeners = new Set<() => void>();
  return {
    navigations: [] as string[],
    get: () => snapshot,
    set: (next: Snapshot) => {
      snapshot = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

vi.mock('next/navigation', () => {
  const router = {
    push: (to: string) => env.navigations.push(to),
    replace: (to: string) => env.navigations.push(to),
  };
  return { useRouter: () => router };
});
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));
vi.mock('@/app/contexts/AuthContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const logout = async () =>
    env.set({ loading: false, isAuthenticated: false, signedOutByChoice: true });
  return {
    useAuth: () => ({
      ...useSyncExternalStore(env.subscribe, env.get),
      user: { documents: [], termsAcceptanceRequired: true },
      logout,
      refreshUser: async () => undefined,
    }),
  };
});

beforeEach(() => {
  env.navigations.length = 0;
  env.set({ loading: false, isAuthenticated: true, signedOutByChoice: false });
  window.history.replaceState(null, '', '/favorites');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => currentLegalResponse()),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe.each([
  ['WhatsappPromptDialog', () => <WhatsappPromptDialog />],
  ['TermsReacceptanceDialog', () => <TermsReacceptanceDialog />],
])('signing out from the %s while a page is open', (_name, dialog) => {
  it('lands on the plain /login: the guard adds no `next` for a person who chose to sign out', async () => {
    const user = userEvent.setup();
    render(
      <>
        {dialog()}
        <RequireAuthentication>
          <p>privada</p>
        </RequireAuthentication>
      </>,
    );

    await user.click(await screen.findByRole('button', { name: 'Sair da conta' }));

    await waitFor(() => expect(env.navigations.length).toBeGreaterThan(0));
    expect(env.navigations.at(-1)).toBe('/login');
    expect(env.navigations.filter((to) => to.includes('next'))).toEqual([]);
  });
});

describe('the guard after a sign-out that was not a choice', () => {
  it('still keeps the page as `next` when the session ends by itself', async () => {
    render(
      <RequireAuthentication>
        <p>privada</p>
      </RequireAuthentication>,
    );

    env.set({ loading: false, isAuthenticated: false, signedOutByChoice: false });

    await waitFor(() => expect(env.navigations).toEqual(['/login?next=%2Ffavorites']));
  });
});
