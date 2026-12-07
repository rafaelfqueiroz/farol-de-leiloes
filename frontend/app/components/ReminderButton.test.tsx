import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders as render } from '@/test/render';
import ReminderButton from '@/app/components/ReminderButton';
import { ApiError } from '@/lib/api-error';

// #145: the reminder dialog's date field is its own chunk (next/dynamic), fetched when the dialog
// opens. Loading it once here is the state of a browser that has it: the dialog's tests read the
// field, not the first fetch.
beforeAll(async () => {
  await import('@/app/components/DateField');
});

// Feature contexts and navigation have no injectable ports; keep the real picker/theme (TS-19).
const env = vi.hoisted(() => ({
  createReminder: vi.fn(),
  deleteReminder: vi.fn(),
  reminder: undefined as { _id: string; scheduledAt: string; channel: string } | undefined,
  signedIn: true,
  push: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: env.push }),
  usePathname: () => '/auction/123',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ role: 'standard', isAuthenticated: env.signedIn }),
}));
vi.mock('../contexts/RemindersContext', () => ({
  useReminders: () => ({
    hasReminderForAuction: () => !!env.reminder,
    getReminderForAuction: () => env.reminder,
    createReminder: env.createReminder,
    deleteReminder: env.deleteReminder,
  }),
}));

beforeEach(() => {
  env.signedIn = true;
  env.push.mockReset();
  env.reminder = undefined;
  env.createReminder.mockReset().mockResolvedValue({});
  env.deleteReminder.mockReset().mockResolvedValue(true);
});

async function openReminder() {
  await userEvent.click(await screen.findByRole('button', { name: 'Criar lembrete' }));
}

describe('ReminderButton dates (AR-23, DS-26)', () => {
  // Preserve #34's ordinary, midnight and leap-year default regressions after the merge.
  it.each([
    ['2026-03-10T15:00:00Z', '10/03/2026 11:00', '2026-03-10T14:00:00.000Z'],
    ['2026-03-10T03:30:00Z', '09/03/2026 23:30', '2026-03-10T02:30:00.000Z'],
    ['2028-03-01T03:30:00Z', '29/02/2028 23:30', '2028-03-01T02:30:00.000Z'],
  ])('defaults one hour before %s', async (auctionDate, display, instant) => {
    render(
      <ReminderButton auctionCode="123" auctionTitle="Imóvel de teste" auctionDate={auctionDate} />,
    );
    await openReminder();
    expect(
      (await screen.findByRole('group', { name: /Data e hora do lembrete/ })).querySelector(
        'input',
      ),
    ).toHaveValue(display);
    await userEvent.click(screen.getByRole('button', { name: 'Criar Lembrete' }));
    expect(env.createReminder).toHaveBeenCalledWith(
      expect.objectContaining({ scheduledAt: instant }),
    );
  });

  it('discards cancelled drafts and recalculates from a changed auction date', async () => {
    const { rerender } = render(
      <ReminderButton
        auctionCode="123"
        auctionTitle="Imóvel de teste"
        auctionDate="2027-01-01T01:30:00Z"
      />,
    );
    await openReminder();
    await userEvent.click(screen.getByRole('spinbutton', { name: 'Horas' }));
    await userEvent.keyboard('20');
    await userEvent.type(screen.getByRole('textbox', { name: 'Nota (opcional)' }), 'Rascunho');
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await openReminder();
    expect(screen.getByRole('spinbutton', { name: 'Horas' })).toHaveTextContent('21');
    expect(screen.getByRole('textbox', { name: 'Nota (opcional)' })).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    rerender(
      <ReminderButton
        auctionCode="123"
        auctionTitle="Imóvel de teste"
        auctionDate="2027-01-02T03:30:00Z"
      />,
    );
    await openReminder();
    expect(screen.getByRole('spinbutton', { name: 'Dia' })).toHaveTextContent('01');
    expect(screen.getByRole('spinbutton', { name: 'Horas' })).toHaveTextContent('23');
  });

  it('starts a fresh default after creating and deleting a reminder', async () => {
    const props = {
      auctionCode: '123',
      auctionTitle: 'Imóvel de teste',
      auctionDate: '2027-01-01T01:30:00Z',
    };
    const { rerender } = render(<ReminderButton {...props} />);
    await openReminder();
    await userEvent.click(screen.getByRole('spinbutton', { name: 'Horas' }));
    await userEvent.keyboard('20');
    await userEvent.click(screen.getByRole('button', { name: 'Criar Lembrete' }));
    env.reminder = { _id: 'r1', scheduledAt: '2026-12-31T23:30:00Z', channel: 'EMAIL' };
    rerender(<ReminderButton {...props} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Gerenciar lembrete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remover Lembrete' }));
    env.reminder = undefined;
    rerender(<ReminderButton {...props} />);
    await openReminder();
    expect(screen.getByRole('spinbutton', { name: 'Horas' })).toHaveTextContent('21');
  });

  it.each(['2027-01-01', '2027-01-01T01:30:00', 'invalid'])(
    'leaves an invalid or date-only auction timestamp editable: %s',
    async (auctionDate) => {
      render(
        <ReminderButton
          auctionCode="123"
          auctionTitle="Imóvel de teste"
          auctionDate={auctionDate}
        />,
      );
      await openReminder();
      await userEvent.click(screen.getByRole('button', { name: 'Criar Lembrete' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Selecione a data e hora do lembrete');
      expect(env.createReminder).not.toHaveBeenCalled();
    },
  );

  it('defaults to one hour before the auction across the Brasília year boundary', async () => {
    render(
      <ReminderButton
        auctionCode="123"
        auctionTitle="Imóvel de teste"
        auctionDate="2027-01-01T01:30:00Z"
      />,
    );
    await openReminder();
    expect(screen.getByRole('spinbutton', { name: 'Dia' })).toHaveTextContent('31');
    expect(screen.getByRole('spinbutton', { name: 'Horas' })).toHaveTextContent('21');
    await userEvent.click(screen.getByRole('button', { name: 'Criar Lembrete' }));
    expect(env.createReminder).toHaveBeenCalledWith({
      auctionId: '123',
      scheduledAt: '2027-01-01T00:30:00.000Z',
      description: undefined,
    });
  });

  it('saves a typed hour as a Brasília instant', async () => {
    render(
      <ReminderButton
        auctionCode="123"
        auctionTitle="Imóvel de teste"
        auctionDate="2027-01-01T01:30:00Z"
      />,
    );
    await openReminder();
    const hour = screen.getByRole('spinbutton', { name: 'Horas' });
    await userEvent.click(hour);
    await userEvent.keyboard('20');
    expect(hour).toHaveTextContent('20');
    await userEvent.click(screen.getByRole('button', { name: 'Criar Lembrete' }));
    expect(env.createReminder).toHaveBeenCalledWith(
      expect.objectContaining({ scheduledAt: '2026-12-31T23:30:00.000Z' }),
    );
  });

  it('formats an existing reminder with DateText in Brasília', async () => {
    env.reminder = { _id: 'r1', scheduledAt: '2027-01-01T01:30:00Z', channel: 'EMAIL' };
    render(<ReminderButton auctionCode="123" auctionTitle="Imóvel de teste" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Gerenciar lembrete' }));
    expect(screen.getByText('31/12/2026 22:30')).toHaveAttribute(
      'datetime',
      '2027-01-01T01:30:00.000Z',
    );
  });

  // DL-007-05: delivery is by e-mail whatever channel a legacy row carries
  it('says an existing reminder arrives by e-mail, even a legacy WhatsApp one', async () => {
    env.reminder = { _id: 'r1', scheduledAt: '2027-01-01T01:30:00Z', channel: 'WHATSAPP' };
    render(<ReminderButton auctionCode="123" auctionTitle="Imóvel de teste" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Gerenciar lembrete' }));
    expect(screen.getByText(/Lembrete agendado para/)).toHaveTextContent(/por e-mail$/);
    expect(screen.queryByText(/WhatsApp/)).not.toBeInTheDocument();
  });

  // DL-007-05, AR-51: no channel picker, no SMS/WhatsApp, no plan gate; the reminder comes by e-mail
  it('offers no channel choice and says the reminder arrives by e-mail', async () => {
    render(<ReminderButton auctionCode="123" auctionTitle="Imóvel de teste" />);
    await openReminder();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByText(/SMS|WhatsApp|Canal de notificação|Standard\/Premium/)).toBeNull();
    expect(screen.getByText('O lembrete chega por e-mail.')).toBeVisible();
  });

  it.each(['light', 'dark'] as const)(
    'has an accessible open picker form in %s (TS-19)',
    async (scheme) => {
      const { baseElement } = render(
        <ReminderButton auctionCode="123" auctionTitle="Imóvel de teste" />,
        { scheme },
      );
      await openReminder();
      // the date field is a lazy chunk (#145): check the form once it is there
      await screen.findByRole('group', { name: /Data e hora do lembrete/ });
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );
});

// SPEC-005 BR-005-02, BR-005-03, BR-005-26: the property page's "Criar lembrete".
describe('ReminderButton when the account holds the most reminders it may (AR-39)', () => {
  it('shows the limit message from the catalogue, with the limit, and keeps the dialog open', async () => {
    env.createReminder.mockRejectedValue(
      new ApiError('REMINDER_LIMIT_REACHED', { limit: 50 }, 409),
    );
    render(
      <ReminderButton
        auctionCode="123"
        auctionTitle="Imóvel de teste"
        auctionDate="2027-01-01T01:30:00Z"
      />,
    );
    await openReminder();
    await userEvent.click(screen.getByRole('button', { name: 'Criar Lembrete' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Você atingiu o limite de 50 lembretes agendados. Exclua um lembrete para criar outro.',
    );
    expect(screen.getByRole('button', { name: 'Criar Lembrete' })).toBeInTheDocument();
  });
});

describe('ReminderButton on the property page', { timeout: 30_000 }, () => {
  it('is a labelled text button when asked to be, not only the bell', () => {
    render(<ReminderButton variant="button" auctionCode="123" auctionTitle="Imóvel de teste" />);

    expect(screen.getByRole('button', { name: 'Criar lembrete' })).toHaveTextContent(
      'Criar lembrete',
    );
  });

  it('reads "Gerenciar lembrete" once the property has one', () => {
    env.reminder = { _id: 'r1', scheduledAt: '2027-01-01T01:30:00Z', channel: 'EMAIL' };
    render(<ReminderButton variant="button" auctionCode="123" auctionTitle="Imóvel de teste" />);

    expect(screen.getByRole('button', { name: 'Gerenciar lembrete' })).toHaveTextContent(
      'Gerenciar lembrete',
    );
  });

  it('opens a form with no date to start from when the property has none', async () => {
    render(<ReminderButton variant="button" auctionCode="123" auctionTitle="Imóvel de teste" />);
    await openReminder();

    expect(screen.getByRole('dialog', { name: 'Criar Lembrete' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Criar Lembrete' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Selecione a data e hora do lembrete');
    expect(env.createReminder).not.toHaveBeenCalled();
  });

  it('invites a visitor to sign in, with the account prompt, and saves nothing', async () => {
    env.signedIn = false;
    render(<ReminderButton variant="button" auctionCode="123" auctionTitle="Imóvel de teste" />);
    await openReminder();

    const prompt = await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' });
    expect(prompt).toHaveAccessibleDescription(/Para criar lembretes você precisa de uma conta/);
    expect(screen.queryByRole('dialog', { name: 'Criar Lembrete' })).not.toBeInTheDocument();
    expect(env.push).not.toHaveBeenCalled();
    expect(env.createReminder).not.toHaveBeenCalled();
  });

  it.each(['light', 'dark'] as const)('passes axe as a text button (%s)', async (scheme) => {
    const { container } = render(
      <ReminderButton variant="button" auctionCode="123" auctionTitle="Imóvel de teste" />,
      { scheme },
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
