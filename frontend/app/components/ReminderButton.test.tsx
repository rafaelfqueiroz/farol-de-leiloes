import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReminderButton from '@/app/components/ReminderButton';
import { ApiError } from '@/lib/api-error';
import { axe, renderWithProviders } from '@/test/render';
import { reminderRecord } from '@/test/reminder-record';
import { fetchWithReminderEmails } from './notifications/notifications-test-support';

const env = vi.hoisted(() => ({
  createReminder: vi.fn(),
  signedIn: true,
  push: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: env.push }),
  usePathname: () => '/auction/8555512345678',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ role: 'free', isAuthenticated: env.signedIn }),
}));
// the button needs only the mutation: it never reads the list (several reminders are allowed)
vi.mock('../contexts/RemindersContext', () => ({
  useReminders: () => ({ createReminder: env.createReminder, updateReminder: vi.fn() }),
}));

const NOW = new Date('2026-12-02T13:00:00.000Z');
const ROUNDS = [
  { label: '1º Leilão', date: '2027-03-02T13:00:00.000Z' },
  { label: '2º Leilão', date: '2027-03-09T13:00:00.000Z' },
];

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(fetchWithReminderEmails(true)));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  env.signedIn = true;
  env.push.mockReset();
  env.createReminder
    .mockReset()
    .mockResolvedValue(reminderRecord({ sendAt: '2027-03-01T13:00:00.000Z' }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderButton() {
  return renderWithProviders(
    <ReminderButton
      auctionCode="8555512345678"
      auctionTitle="Casa em Nova Parnamirim, Parnamirim/RN"
      rounds={ROUNDS}
    />,
  );
}

// SPEC-007 BR-007-13, BR-007-16, BR-007-17 (frames s1, s5); owner decision P5-A: only on the property page
describe('ReminderButton', () => {
  it('is the outlined "Criar lembrete" that opens the dialog with the property dates', async () => {
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole('button', { name: 'Criar lembrete' }));

    const dialog = screen.getByRole('dialog', { name: 'Criar lembrete' });
    expect(within(dialog).getByText(/imóvel nº 8555512345678/)).toBeVisible();
    expect(within(dialog).getAllByRole('radio')).toHaveLength(2);
  });

  it('invites a visitor to sign in and opens nothing (BR-005-02)', async () => {
    env.signedIn = false;
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole('button', { name: 'Criar lembrete' }));

    expect(await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' })).toBeVisible();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(env.createReminder).not.toHaveBeenCalled();
  });

  it('confirms with the send time in Brasília, closes the dialog and stays available for another reminder (BR-007-16)', async () => {
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole('button', { name: 'Criar lembrete' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Criar lembrete' })).getByRole('button', {
        name: 'Criar lembrete',
      }),
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Lembrete criado: enviaremos em 01/03/2027 10:00 (horário de Brasília).',
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // still "Criar lembrete", never "Gerenciar": the person may have several on this property
    const again = screen.getByRole('button', { name: 'Criar lembrete' });
    expect(again).toBeEnabled();

    await user.click(again);
    // a fresh draft each time
    expect(screen.getByRole('radio', { name: '1º Leilão' })).toBeChecked();
    expect(screen.getByRole('textbox', { name: 'Antecedência' })).toHaveValue('1');
  });

  it('sends the property number and a date and lead time, nothing else', async () => {
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole('button', { name: 'Criar lembrete' }));
    await user.click(screen.getByRole('radio', { name: '2º Leilão' }));
    await user.click(screen.getByRole('button', { name: '1 semana' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Criar lembrete' }),
    );

    expect(env.createReminder).toHaveBeenCalledWith({
      auctionCode: '8555512345678',
      roundLabel: '2º Leilão',
      leadMinutes: 7 * 1440,
    });
  });

  it('cancelling creates nothing and leaves the page as it was', async () => {
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole('button', { name: 'Criar lembrete' }));
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(env.createReminder).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it.each(['light', 'dark'] as const)('has no axe violations in the %s scheme', async (scheme) => {
    const { container } = renderWithProviders(
      <ReminderButton auctionCode="8555512345678" auctionTitle="Casa" rounds={ROUNDS} />,
      { scheme },
    );

    expect(await axe(container)).toHaveNoViolations();
  });
});

// AR-39: the account's refusals come from the errors catalogue, and the dialog stays open (SPEC-007)
describe('ReminderButton when the API refuses the creation (AR-39)', () => {
  async function submit() {
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole('button', { name: 'Criar lembrete' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Criar lembrete' })).getByRole('button', {
        name: 'Criar lembrete',
      }),
    );
  }

  it('shows the limit message with the limit and keeps the dialog open (REMINDER_LIMIT_REACHED)', async () => {
    env.createReminder.mockRejectedValue(
      new ApiError('REMINDER_LIMIT_REACHED', { limit: 50 }, 409),
    );
    await submit();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Você atingiu o limite de 50 lembretes agendados. Exclua um lembrete para criar outro.',
    );
    expect(screen.getByRole('dialog', { name: 'Criar lembrete' })).toBeVisible();
  });

  it('shows the throttling message and keeps the dialog open (429 TOO_MANY_REQUESTS)', async () => {
    env.createReminder.mockRejectedValue(new ApiError('TOO_MANY_REQUESTS', {}, 429));
    await submit();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.',
    );
    expect(screen.getByRole('dialog', { name: 'Criar lembrete' })).toBeVisible();
  });
});
