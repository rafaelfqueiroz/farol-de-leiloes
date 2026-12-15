import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReminderDialog, { type ReminderDateOption } from './ReminderDialog';
import { ApiError } from '@/lib/api-error';
import { axe, renderWithProviders } from '@/test/render';
import { reminderRecord } from '@/test/reminder-record';

const env = vi.hoisted(() => ({ createReminder: vi.fn(), updateReminder: vi.fn() }));
vi.mock('@/app/contexts/RemindersContext', () => ({
  useReminders: () => ({
    createReminder: env.createReminder,
    updateReminder: env.updateReminder,
  }),
}));

// "today" is 02/12/2026 10:00 in Brasília (13:00Z), as in the frame
const NOW = new Date('2026-12-02T13:00:00.000Z');
const R1: ReminderDateOption = { label: '1º Leilão', date: '2027-03-02T13:00:00.000Z' };
const R2: ReminderDateOption = { label: '2º Leilão', date: '2027-03-09T13:00:00.000Z' };
// 1º Leilão already over (SPEC-007 frame s2)
const OVER: ReminderDateOption = { label: '1º Leilão', date: '2026-11-10T13:00:00.000Z' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  env.createReminder.mockReset().mockResolvedValue(reminderRecord());
  env.updateReminder.mockReset().mockResolvedValue(reminderRecord({ leadMinutes: 4320 }));
});
afterEach(() => vi.useRealTimers());

function renderCreate(
  rounds: ReminderDateOption[] = [R1, R2],
  handlers: { onClose?: () => void; onSaved?: (reminder: unknown) => void } = {},
) {
  return renderWithProviders(
    <ReminderDialog
      mode="create"
      auctionCode="8555512345678"
      propertyTitle="Casa em Nova Parnamirim, Parnamirim/RN"
      rounds={rounds}
      onClose={handlers.onClose ?? vi.fn()}
      onSaved={handlers.onSaved ?? vi.fn()}
    />,
  );
}

const amount = () => screen.getByRole('textbox', { name: 'Antecedência' });
const unit = () => screen.getByRole('combobox', { name: 'Unidade' });
const create = () => screen.getByRole('button', { name: 'Criar lembrete' });
const sendLine = () => screen.getByText(/Enviaremos em/);

// SPEC-007 BR-007-13 to BR-007-16, DL-007-05, DL-007-06 (frames s1 to s5)
describe('ReminderDialog, creating', () => {
  it('lists the property dates still to come, each with its round and its time in Brasília (BR-007-13)', () => {
    renderCreate();

    const dialog = screen.getByRole('dialog', { name: 'Criar lembrete' });
    expect(
      within(dialog).getByText(/Casa em Nova Parnamirim, Parnamirim\/RN · imóvel nº 8555512345678/),
    ).toBeVisible();
    const group = within(dialog).getByRole('group', { name: 'Para qual data?' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('aria-labelledby'))).toHaveLength(2);
    expect(within(group).getByRole('radio', { name: '1º Leilão' })).toHaveAccessibleDescription(
      '02/03/2027 10:00 (horário de Brasília)',
    );
    expect(within(group).getByRole('radio', { name: '2º Leilão' })).toHaveAccessibleDescription(
      '09/03/2027 10:00 (horário de Brasília)',
    );
  });

  it('offers no date that has passed: the one left is chosen and says so (frame s2)', () => {
    renderCreate([OVER, R2]);

    const group = screen.getByRole('group', { name: 'Para qual data?' });
    expect(within(group).queryByRole('radio', { name: '1º Leilão' })).not.toBeInTheDocument();
    expect(within(group).getByRole('radio', { name: '2º Leilão' })).toBeChecked();
    expect(within(group).getByText('Esta é a única data que ainda não passou.')).toBeVisible();
  });

  it('chooses the nearest date and a lead time of 1 day, and says when it will send, in Brasília time', () => {
    renderCreate();

    expect(screen.getByRole('radio', { name: '1º Leilão' })).toBeChecked();
    expect(amount()).toHaveValue('1');
    expect(unit()).toHaveValue('days');
    expect(screen.getByRole('button', { name: '1 dia' })).toHaveAttribute('aria-pressed', 'true');
    // 02/03/2027 10:00 minus one day
    expect(sendLine()).toHaveTextContent('Enviaremos em 01/03/2027 10:00 (horário de Brasília).');
    expect(sendLine().closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');
  });

  it('recomputes the send time when another date is chosen', async () => {
    const user = userEvent.setup();
    renderCreate();

    await user.click(screen.getByRole('radio', { name: '2º Leilão' }));

    expect(sendLine()).toHaveTextContent('Enviaremos em 08/03/2027 10:00 (horário de Brasília).');
  });

  it.each([
    ['1 hora', '1', 'hours', '02/03/2027 09:00'],
    ['1 dia', '1', 'days', '01/03/2027 10:00'],
    ['3 dias', '3', 'days', '27/02/2027 10:00'],
    ['1 semana', '7', 'days', '23/02/2027 10:00'],
  ])('the shortcut "%s" fills the number and the unit (DL-007-06)', async (name, n, u, when) => {
    const user = userEvent.setup();
    renderCreate();

    await user.click(screen.getByRole('button', { name }));

    expect(amount()).toHaveValue(n);
    expect(unit()).toHaveValue(u);
    expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    expect(sendLine()).toHaveTextContent(`Enviaremos em ${when} (horário de Brasília).`);
  });

  it('takes a lead time typed in the number and the unit, and no shortcut shows as pressed', async () => {
    const user = userEvent.setup();
    renderCreate();

    await user.clear(amount());
    await user.type(amount(), '90');
    await user.selectOptions(unit(), 'minutes');

    // 90 minutes before 02/03/2027 10:00
    expect(sendLine()).toHaveTextContent('Enviaremos em 02/03/2027 08:30 (horário de Brasília).');
    for (const chip of screen.getAllByRole('button', {
      name: /^(1 hora|1 dia|3 dias|1 semana)$/,
    })) {
      expect(chip).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it('0 sends at the date itself', async () => {
    const user = userEvent.setup();
    renderCreate();

    await user.clear(amount());
    await user.type(amount(), '0');

    expect(sendLine()).toHaveTextContent('Enviaremos em 02/03/2027 10:00 (horário de Brasília).');
    expect(create()).toBeEnabled();
  });

  it('starts at 1 hour when a day before is already past: the date is tomorrow morning', () => {
    // 03/12/2026 10:00 in Brasília, a day and an hour before the nearest date is the past
    renderCreate([{ label: '1º Leilão', date: '2026-12-03T13:00:00.000Z' }]);

    expect(amount()).toHaveValue('1');
    expect(unit()).toHaveValue('hours');
    expect(sendLine()).toHaveTextContent('Enviaremos em 03/12/2026 09:00 (horário de Brasília).');
    expect(create()).toBeEnabled();
  });

  it('refuses a send time that has passed: the message, no send line, "Criar lembrete" off (frame s3, BR-007-14)', async () => {
    const user = userEvent.setup();
    renderCreate();

    await user.clear(amount());
    await user.type(amount(), '120');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Esse horário já passou. Escolha uma antecedência menor.',
    );
    expect(amount()).toBeInvalid();
    expect(screen.queryByText(/Enviaremos em/)).not.toBeInTheDocument();
    expect(create()).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '3 dias' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(create()).toBeEnabled();
  });

  it.each([
    ['', 'Digite um número inteiro, de 0 em diante.'],
    ['1,5', 'Digite um número inteiro, de 0 em diante.'],
    ['-1', 'Digite um número inteiro, de 0 em diante.'],
    ['367', 'A antecedência máxima é de 366 dias.'],
  ])('refuses the lead time %j (BR-007-15)', async (typed, message) => {
    const user = userEvent.setup();
    renderCreate();

    await user.clear(amount());
    if (typed) await user.type(amount(), typed);

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(create()).toBeDisabled();
  });

  it('re-checks the send time against the clock when the person submits: it passed while the dialog was open (BR-007-14)', async () => {
    const user = userEvent.setup();
    renderCreate();
    expect(create()).toBeEnabled();

    // 01/03/2027 10:00 in Brasília is the default send time (1 day before the 1º Leilão): now past it
    vi.setSystemTime(new Date('2027-03-01T13:00:01.000Z'));
    await user.click(create());

    expect(env.createReminder).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Esse horário já passou. Escolha uma antecedência menor.',
    );
    expect(create()).toBeDisabled();
  });

  it('keeps the date the person chose when it passes while the dialog is open: the message shows, nothing is sent (BR-007-14, DS-19)', async () => {
    const user = userEvent.setup();
    renderCreate();
    expect(screen.getByRole('radio', { name: '1º Leilão' })).toBeChecked();

    // the 1º Leilão (02/03/2027 10:00) is over by the time of the click
    vi.setSystemTime(new Date('2027-03-02T13:00:01.000Z'));
    await user.click(create());

    expect(env.createReminder).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: '1º Leilão' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '2º Leilão' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Esse horário já passou. Escolha uma antecedência menor.',
    );

    // another date, still ahead, is a way out
    await user.click(screen.getByRole('radio', { name: '2º Leilão' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sends the property number, the round label and the lead time in minutes, and no channel (DL-007-05)', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const onClose = vi.fn();
    renderCreate([R1, R2], { onSaved, onClose });

    await user.click(screen.getByRole('radio', { name: '2º Leilão' }));
    await user.click(screen.getByRole('button', { name: '3 dias' }));
    await user.click(create());

    expect(env.createReminder).toHaveBeenCalledTimes(1);
    expect(env.createReminder).toHaveBeenCalledWith({
      auctionCode: '8555512345678',
      roundLabel: '2º Leilão',
      leadMinutes: 4320,
    });
    expect(onSaved).toHaveBeenCalledWith(reminderRecord());
    expect(onClose).toHaveBeenCalled();
  });

  it('offers no choice of channel, and says the reminder goes by e-mail, by the notification preferences (DL-007-05)', () => {
    renderCreate();

    expect(screen.queryByText(/canal/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/SMS|WhatsApp/)).not.toBeInTheDocument();
    // SPEC-008 BR-008-02: the phrase is the link to the preferences page
    const preferences = screen.getByRole('link', { name: 'preferências de notificação' });
    expect(preferences).toHaveAttribute('href', '/profile/notifications');
    expect(preferences.parentElement).toHaveTextContent(
      'Você recebe este lembrete por e-mail. Para mudar, ajuste suas preferências de notificação.',
    );
  });

  it('says a same reminder exists, at the top and as an alert, and stays open for another lead time (frame s4, BR-007-16)', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    env.createReminder.mockRejectedValue(new ApiError('REMINDER_DUPLICATE', {}, 409));
    renderCreate([R1, R2], { onClose });

    await user.click(screen.getByRole('radio', { name: '2º Leilão' }));
    await user.click(create());

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Você já tem um lembrete igual a este: 2º Leilão, 1 dia antes.',
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(create()).toBeEnabled();

    // the person changes the lead time and the notice goes
    await user.click(screen.getByRole('button', { name: '3 dias' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the catalogue text of any other refusal in an alert and stays open', async () => {
    const user = userEvent.setup();
    env.createReminder.mockRejectedValue(new ApiError('AUCTION_NOT_ACTIVE', {}, 409));
    renderCreate();

    await user.click(create());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Este imóvel não está mais disponível, então não é possível criar lembretes para ele.',
    );
  });

  it('says the account is at its limit, with the number, and stays open (REMINDER_LIMIT_REACHED, AR-39)', async () => {
    const user = userEvent.setup();
    env.createReminder.mockRejectedValue(
      new ApiError('REMINDER_LIMIT_REACHED', { limit: 50 }, 409),
    );
    renderCreate();

    await user.click(create());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Você atingiu o limite de 50 lembretes agendados. Exclua um lembrete para criar outro.',
    );
    expect(create()).toBeEnabled();
  });

  it('uses the singular when the limit is 1 (ICU plural)', async () => {
    const user = userEvent.setup();
    env.createReminder.mockRejectedValue(new ApiError('REMINDER_LIMIT_REACHED', { limit: 1 }, 409));
    renderCreate();

    await user.click(create());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Você atingiu o limite de 1 lembrete agendado.',
    );
  });

  it('says to wait when the throttle answers 429 on create (TOO_MANY_REQUESTS)', async () => {
    const user = userEvent.setup();
    env.createReminder.mockRejectedValue(new ApiError('TOO_MANY_REQUESTS', {}, 429));
    renderCreate();

    await user.click(create());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.',
    );
  });

  it('puts the API refusal of a past send time under the lead time, where the client check would (the server is the authority)', async () => {
    const user = userEvent.setup();
    env.createReminder.mockRejectedValue(new ApiError('REMINDER_DATE_IN_PAST', {}, 400));
    renderCreate();

    await user.click(create());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Esse horário já passou. Escolha uma antecedência menor.',
    );
    expect(amount()).toBeInvalid();
    expect(create()).toBeDisabled();
  });

  it('says there is no date to remind when none is left, and creates nothing', () => {
    renderCreate([OVER]);

    expect(
      screen.getByText('Este imóvel não tem mais uma data futura para o lembrete.'),
    ).toBeVisible();
    expect(create()).toBeDisabled();
  });

  it('keeps focus in the dialog on the first date and closes with Cancelar', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderCreate([R1, R2], { onClose });

    expect(screen.getByRole('radio', { name: '1º Leilão' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(onClose).toHaveBeenCalled();
    expect(env.createReminder).not.toHaveBeenCalled();
  });

  it.each(['light', 'dark'] as const)('has no axe violations in the %s scheme', async (scheme) => {
    const { baseElement } = renderWithProviders(
      <ReminderDialog
        mode="create"
        auctionCode="8555512345678"
        propertyTitle="Casa em Nova Parnamirim, Parnamirim/RN"
        rounds={[R1, R2]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
      { scheme },
    );

    expect(await axe(baseElement)).toHaveNoViolations();
  });
});

// BR-007-20 (frame s9): a scheduled reminder keeps its date; only the lead time changes
describe('ReminderDialog, changing the lead time', () => {
  function renderEdit(reminder = reminderRecord({ leadMinutes: 1440 })) {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    renderWithProviders(
      <ReminderDialog mode="edit" reminder={reminder} onClose={onClose} onSaved={onSaved} />,
    );
    return { onClose, onSaved };
  }

  it('shows the date as text (no choice of date) and the lead time it has, in the number and the unit', () => {
    renderEdit(reminderRecord({ leadMinutes: 4320, sendAt: '2027-03-06T13:00:00.000Z' }));

    const dialog = screen.getByRole('dialog', { name: 'Alterar antecedência' });
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Data do lembrete')).toBeVisible();
    expect(within(dialog).getByText(/2º Leilão/)).toBeVisible();
    expect(within(dialog).getByText('09/03/2027 10:00', { selector: 'time' })).toBeVisible();
    expect(
      within(dialog).getByText('A data não muda. Para outra data, crie outro lembrete.'),
    ).toBeVisible();
    expect(amount()).toHaveValue('3');
    expect(unit()).toHaveValue('days');
    expect(sendLine()).toHaveTextContent('Enviaremos em 06/03/2027 10:00 (horário de Brasília).');
  });

  it('keeps "Salvar" off until the lead time differs from the one the reminder has', async () => {
    const user = userEvent.setup();
    renderEdit();

    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '3 dias' }));

    expect(screen.getByRole('button', { name: 'Salvar' })).toBeEnabled();
  });

  it('sends only the lead time, and hands back the reminder the API answered with', async () => {
    const user = userEvent.setup();
    const { onSaved, onClose } = renderEdit();

    await user.click(screen.getByRole('button', { name: '3 dias' }));
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(env.updateReminder).toHaveBeenCalledWith('64b7f0000000000000000001', {
      leadMinutes: 4320,
    });
    expect(env.createReminder).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith(reminderRecord({ leadMinutes: 4320 }));
    expect(onClose).toHaveBeenCalled();
  });

  it('refuses a send time that has passed here too (frame s9)', async () => {
    const user = userEvent.setup();
    // 02/12/2026 15:00 in Brasília: a day before is already past
    renderEdit(
      reminderRecord({
        dateAt: '2026-12-02T18:00:00.000Z',
        sendAt: '2026-12-02T17:00:00.000Z',
        leadMinutes: 60,
      }),
    );

    await user.click(screen.getByRole('button', { name: '1 dia' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Esse horário já passou.');
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  });

  it('says to wait when the throttle answers 429 on edit (TOO_MANY_REQUESTS)', async () => {
    const user = userEvent.setup();
    env.updateReminder.mockRejectedValue(new ApiError('TOO_MANY_REQUESTS', {}, 429));
    const { onClose } = renderEdit();

    await user.click(screen.getByRole('button', { name: '3 dias' }));
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.',
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says it was already sent when the API refuses a reminder that went out meanwhile', async () => {
    const user = userEvent.setup();
    env.updateReminder.mockRejectedValue(new ApiError('REMINDER_ALREADY_SENT', {}, 409));
    renderEdit();

    await user.click(screen.getByRole('button', { name: '3 dias' }));
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Este lembrete já foi enviado e não pode mais ser alterado.',
    );
  });

  it.each(['light', 'dark'] as const)('has no axe violations in the %s scheme', async (scheme) => {
    const { baseElement } = renderWithProviders(
      <ReminderDialog
        mode="edit"
        reminder={reminderRecord()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
      { scheme },
    );

    expect(await axe(baseElement)).toHaveNoViolations();
  });
});
