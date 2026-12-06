import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/test/render';
import RemindersPage from './page';

// the list has its own spec (RemindersView.test.tsx); this one proves the page puts it in the
// shell with no plan check (#251): a free account is not asked to upgrade
const env = vi.hoisted(() => ({ auth: { loading: false, isAuthenticated: true, role: 'free' } }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('@/app/components/RemindersView', () => ({ default: () => <h1>Lembretes</h1> }));

describe('reminders page (/reminders)', () => {
  it('shows the list to a free account: reminders have no plan tier (#251)', () => {
    render(<RemindersPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Lembretes' })).toBeInTheDocument();
    expect(screen.queryByText('Acesso restrito')).not.toBeInTheDocument();
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
  });
});
