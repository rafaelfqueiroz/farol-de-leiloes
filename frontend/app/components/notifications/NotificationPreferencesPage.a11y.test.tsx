import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResendVerificationProvider } from '@/app/contexts/ResendVerificationContext';
import { axe, renderWithProviders } from '@/test/render';
import Page from './NotificationPreferencesPage';
import { PREFERENCES, SWITCHES, answer, json } from './notifications-test-support';

// TS-19, DS-22: axe in both schemes, kept apart from the behaviour tests (the runner is slow under
// coverage). Contrast is the E2E's and the token test's; jsdom cannot measure it (TESTING §5).
// the root layout's provider of the wait between confirmation links
function NotificationPreferencesPage() {
  return (
    <ResendVerificationProvider>
      <Page />
    </ResendVerificationProvider>
  );
}

const env = vi.hoisted(() => ({ auth: {} as Record<string, unknown> }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));
vi.mock('@/app/contexts/RemindersContext', () => ({
  useReminders: () => ({ refreshReminders: vi.fn() }),
}));

const fetchMock = vi.fn();
beforeEach(() => {
  env.auth = {
    isAuthenticated: true,
    user: { _id: 'u1', email: 'ana@exemplo.com.br', emailVerified: true },
    resendVerificationEmail: vi.fn(),
    refreshUser: vi.fn(),
  };
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe.each(['light', 'dark'] as const)('NotificationPreferencesPage, axe (%s)', (scheme) => {
  it('has no violation once loaded', async () => {
    fetchMock.mockResolvedValue(answer(PREFERENCES));
    const { container } = renderWithProviders(<NotificationPreferencesPage />, { scheme });
    await screen.findByRole('switch', { name: SWITCHES.changes });

    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no violation with the confirmation that turning reminders off opens (frame F4a)', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/count') ? json({ count: 3 }) : answer(PREFERENCES),
    );
    const user = userEvent.setup();
    const { baseElement } = renderWithProviders(<NotificationPreferencesPage />, { scheme });
    await user.click(await screen.findByRole('switch', { name: SWITCHES.reminders }));
    await screen.findByRole('alertdialog');

    expect(await axe(baseElement)).toHaveNoViolations();
  });

  it('has no violation with the unconfirmed e-mail warning', async () => {
    env.auth = {
      ...env.auth,
      user: { _id: 'u1', email: 'ana@exemplo.com.br', emailVerified: false },
    };
    fetchMock.mockResolvedValue(answer(PREFERENCES));
    const { container } = renderWithProviders(<NotificationPreferencesPage />, { scheme });
    await screen.findByRole('button', { name: 'Reenviar link' });

    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no violation in the skeleton and in the load error', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => undefined));
    const loading = renderWithProviders(<NotificationPreferencesPage />, { scheme });
    expect(await axe(loading.container)).toHaveNoViolations();
    loading.unmount();

    fetchMock.mockResolvedValue(json({ code: 'INTERNAL_ERROR', context: {} }, 500));
    const failed = renderWithProviders(<NotificationPreferencesPage />, { scheme });
    await screen.findByRole('button', { name: 'Tentar novamente' });
    expect(await axe(failed.container)).toHaveNoViolations();
  });
});
