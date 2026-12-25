import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answer, PREFERENCES } from '@/app/components/notifications/notifications-test-support';
import { renderWithProviders } from '@/test/render';
import Page from './page';

vi.mock('@/app/contexts/AuthContext', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    user: { _id: 'u1', email: 'ana@exemplo.com.br', emailVerified: true },
  }),
}));

vi.mock('@/app/contexts/RemindersContext', () => ({
  useReminders: () => ({ refreshReminders: vi.fn() }),
}));

beforeEach(() =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => answer(PREFERENCES)),
  ),
);
afterEach(() => vi.unstubAllGlobals());

describe('/profile/notifications', () => {
  it('renders the notification preferences', async () => {
    renderWithProviders(<Page />);

    expect(await screen.findByRole('heading', { level: 2, name: 'Avisos da conta' })).toBeVisible();
  });

  it('lives under the authentication guard of the (shell) group, not in the public part', () => {
    const app = resolve(import.meta.dirname, '../../../..');
    expect(existsSync(resolve(app, '(shell)/(authenticated)/profile/notifications/page.tsx'))).toBe(
      true,
    );
    expect(existsSync(resolve(app, '(shell)/profile/notifications/page.tsx'))).toBe(false);
  });
});
