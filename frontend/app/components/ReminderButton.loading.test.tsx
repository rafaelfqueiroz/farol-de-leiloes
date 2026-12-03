import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/test/render';
import ReminderButton from '@/app/components/ReminderButton';

// SPEC-003 #145: the date field is its own chunk, fetched when the dialog opens. Here it never
// arrives (a slow 4G link): the dialog must hold its place instead of an empty slot (DS-19).
vi.mock('./DateField', () => new Promise(() => {}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/auction/123',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ role: 'standard', isAuthenticated: true }),
}));
vi.mock('../contexts/RemindersContext', () => ({
  useReminders: () => ({
    hasReminderForAuction: () => false,
    getReminderForAuction: () => undefined,
    createReminder: vi.fn(),
    deleteReminder: vi.fn(),
  }),
}));

describe('ReminderButton while the date field loads (DS-19)', () => {
  it('shows a placeholder where the date field goes', async () => {
    render(<ReminderButton auctionCode="123" auctionTitle="Imóvel de teste" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Criar lembrete' }));

    expect(await screen.findByTestId('reminder-date-loading')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /Data e hora do lembrete/ })).toBeNull();
  });
});
