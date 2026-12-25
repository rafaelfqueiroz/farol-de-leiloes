import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import ReminderDialog, { type ReminderDateOption } from './ReminderDialog';
import { bumpAuthGeneration } from '@/lib/api-client';
import { ApiError } from '@/lib/api-error';
import { axe, renderWithProviders } from '@/test/render';
import { reminderRecord } from '@/test/reminder-record';
import {
  PREFERENCES,
  answer,
  fetchWithReminderEmails,
  json,
  withEvent,
} from '@/app/components/notifications/notifications-test-support';

const env = vi.hoisted(() => ({
  createReminder: vi.fn(),
  updateReminder: vi.fn(),
  accountKey: 'a',
}));
vi.mock('@/app/contexts/RemindersContext', () => ({
  useReminders: () => ({
    createReminder: env.createReminder,
    updateReminder: env.updateReminder,
    accountKey: env.accountKey,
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
  env.accountKey = 'a';
  env.createReminder.mockReset().mockResolvedValue(reminderRecord());
  env.updateReminder.mockReset().mockResolvedValue(reminderRecord({ leadMinutes: 4320 }));
  vi.stubGlobal('fetch', vi.fn(fetchWithReminderEmails(true)));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

// SPEC-008 BR-008-06 (frames F4c and F4d, choice 12 A): while reminder e-mails are off the form asks
// to turn them on first.
describe('ReminderDialog with reminder e-mails off', () => {
  const PREFERENCES_URL = '/api/notifications/preferences';
  const OFF = withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', false);
  const put = vi.fn();

  beforeEach(() => {
    put.mockReset().mockResolvedValue(json({ preferences: PREFERENCES, cancelledReminders: 0 }));
    vi.stubGlobal('fetch', vi.fn(fetchWithReminderEmails(false, (url, init) => put(url, init))));
  });

  const turnOn = () => screen.getByRole('button', { name: 'Ligar lembretes por e-mail' });
  // "e-mail" is in its own box, so the sentence is matched on the paragraph's whole text
  const isTitle = (_content: string, element: Element | null) =>
    element?.tagName === 'P' && element.textContent === 'Os lembretes por e-mail estão desligados';
  const title = () => screen.findByText(isTitle);

  it('says so, with the focus on the button that turns them on, and "Criar lembrete" off', async () => {
    renderCreate();

    expect(await title()).toBeVisible();
    expect(screen.getByText('Ligue para criar este lembrete.')).toBeVisible();
    expect(turnOn()).toHaveFocus();
    expect(turnOn()).toHaveAccessibleDescription(
      /Os lembretes por e-mail estão desligados.*Ligue para criar este lembrete\./,
    );
    expect(create()).toBeDisabled();
    expect(screen.queryByText(/Você recebe este lembrete por e-mail/)).toBeNull();
    // the rest of the form stays as it was
    expect(sendLine()).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeEnabled();
  });

  it('turning them on: holds the form, then says it and moves the focus to "Criar lembrete" (states 7 and 8)', async () => {
    let release: (response: Response) => void = () => undefined;
    put.mockImplementation(() => new Promise<Response>((resolve) => (release = resolve)));
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderCreate([R1, R2], { onClose });
    await title();

    await user.click(turnOn());

    expect(put.mock.calls[0]?.[0]).toBe(PREFERENCES_URL);
    expect(JSON.parse((put.mock.calls[0]?.[1] as RequestInit).body as string)).toEqual({
      preferences: [{ eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: true }],
    });
    expect(screen.getByRole('button', { name: 'Ligando…' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(create()).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => release(json({ preferences: PREFERENCES, cancelledReminders: 0 })));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Lembretes por e-mail ligados. Você já pode criar este lembrete.',
    );
    expect(screen.queryByText(isTitle)).toBeNull();
    expect(screen.getByText(/Você recebe este lembrete por e-mail/)).toBeVisible();
    expect(create()).toBeEnabled();
    await waitFor(() => expect(create()).toHaveFocus());
    expect(env.createReminder).not.toHaveBeenCalled();
  });

  it.each([
    [
      'it fails',
      () => json({ code: 'INTERNAL_ERROR', context: {} }, 500),
      'Não foi possível ligar os lembretes. Tente de novo.',
    ],
    [
      'the API cannot be reached',
      () => Promise.reject(new TypeError('fetch failed')),
      'Não foi possível ligar os lembretes. Tente de novo.',
    ],
    [
      'it was changed too often',
      () => json({ code: 'TOO_MANY_REQUESTS', context: {} }, 429),
      'Você alterou as preferências muitas vezes. Tente de novo em instantes.',
    ],
  ])('stays off and says so when %s (state 9)', async (_why, failure, message) => {
    put.mockImplementation(async () => failure());
    const user = userEvent.setup();
    renderCreate();
    await title();

    await user.click(turnOn());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(turnOn()).toBeEnabled();
    expect(create()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeEnabled();
  });

  it('shows the same note when changing a lead time, and "Salvar" stays available', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ReminderDialog
        mode="edit"
        reminder={reminderRecord()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    expect(await title()).toBeVisible();
    expect(turnOn()).toBeVisible();

    await user.click(screen.getByRole('button', { name: '3 dias' }));

    expect(screen.getByRole('button', { name: 'Salvar' })).toBeEnabled();
  });

  it('turned on with the lead time untouched ("Salvar" still off): the focus goes to the lead time', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ReminderDialog
        mode="edit"
        reminder={reminderRecord()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await title();

    await user.click(turnOn());

    expect(await screen.findByRole('status')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
    await waitFor(() => expect(amount()).toHaveFocus());
  });

  it.each<[string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>, () => HTMLElement]>(
    [
      ['clicked into the lead time', (user) => user.click(amount()), () => amount()],
      [
        'moved the focus without a key or a click (a screen reader)',
        async () => act(() => amount().focus()),
        () => amount(),
      ],
      [
        'clicked the date already chosen',
        (user) => user.click(screen.getByRole('radio', { name: '1º Leilão' })),
        () => screen.getByRole('radio', { name: '1º Leilão' }),
      ],
    ],
  )(
    'the notice leaves the focus alone when the person has %s before it appeared',
    async (_how, interact, where) => {
      let release: (response: Response) => void = () => undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn(() => new Promise<Response>((resolve) => (release = resolve))),
      );
      const user = userEvent.setup();
      renderCreate();
      await interact(user);

      await act(async () => release(answer(OFF)));

      expect(await title()).toBeVisible();
      expect(where()).toHaveFocus();
    },
  );

  it('the notice takes the focus of a form nobody has used, however late it appears (frame F4c)', async () => {
    let release: (response: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve))),
    );
    renderCreate();

    await act(async () => release(answer(OFF)));

    await waitFor(() => expect(turnOn()).toHaveFocus());
  });

  it('holds "Salvar" too while they are being turned on (state 7)', async () => {
    put.mockImplementation(() => new Promise<Response>(() => undefined));
    const user = userEvent.setup();
    renderWithProviders(
      <ReminderDialog
        mode="edit"
        reminder={reminderRecord()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await title();
    await user.click(screen.getByRole('button', { name: '3 dias' }));

    await user.click(turnOn());

    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
  });

  it('says the 24-hour limit where the other limit is said', async () => {
    vi.stubGlobal('fetch', vi.fn(fetchWithReminderEmails(true)));
    env.createReminder.mockRejectedValue(
      new ApiError('REMINDER_DAILY_LIMIT_REACHED', { limit: 50 }),
    );
    const user = userEvent.setup();
    renderCreate();

    await user.click(create());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Você atingiu o limite de lembretes criados em 24 horas. Tente novamente mais tarde.',
    );
  });

  it('a create the API refuses with REMINDER_EMAILS_OFF (turned off meanwhile) shows the note', async () => {
    vi.stubGlobal('fetch', vi.fn(fetchWithReminderEmails(true)));
    env.createReminder.mockRejectedValue(new ApiError('REMINDER_EMAILS_OFF'));
    const user = userEvent.setup();
    renderCreate();

    await user.click(create());

    expect(await title()).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(create()).toBeDisabled();
    // the person's own action turned their button off: the next step takes the focus
    await waitFor(() => expect(turnOn()).toHaveFocus());
  });

  it('a preference read that arrives after the refusal does not put the form back as on', async () => {
    let release: (response: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve))),
    );
    env.createReminder.mockRejectedValue(new ApiError('REMINDER_EMAILS_OFF'));
    const user = userEvent.setup();
    renderCreate();
    await user.click(create());
    expect(await title()).toBeVisible();

    // the read was answered before the e-mails were turned off elsewhere
    await act(async () => release(answer(PREFERENCES)));

    expect(screen.getByText(isTitle)).toBeVisible();
    expect(create()).toBeDisabled();
  });

  it.each([
    ['cannot be read', () => Promise.reject(new TypeError('fetch failed'))],
    ['does not list the event', () => Promise.resolve(answer([]))],
  ])(
    'when the preference %s, the form is as with e-mails on (the API still refuses)',
    async (_how, read) => {
      const fetchMock = vi.fn(read);
      vi.stubGlobal('fetch', fetchMock);
      renderCreate();
      await act(async () => undefined);

      expect(fetchMock).toHaveBeenCalled();
      expect(screen.queryByText(isTitle)).toBeNull();
      expect(screen.getByText(/Você recebe este lembrete por e-mail/)).toBeVisible();
      expect(create()).toBeEnabled();
    },
  );

  // SC-02, BR-001-18: the save under way belongs to the account that pressed the button
  it.each([
    ['saved', () => json({ preferences: PREFERENCES, cancelledReminders: 0 })],
    ['failed', () => json({ code: 'INTERNAL_ERROR', context: {} }, 500)],
  ])(
    'another account takes over while turning on: the answer (%s) changes nothing for it',
    async (_how, answerPut) => {
      let release: (response: Response) => void = () => undefined;
      put.mockImplementation(() => new Promise<Response>((resolve) => (release = resolve)));
      const user = userEvent.setup();
      const dialog = () => (
        <ReminderDialog
          mode="create"
          auctionCode="8555512345678"
          propertyTitle="Casa"
          rounds={[R1, R2]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      );
      const view = renderWithProviders(dialog());
      await title();
      await user.click(turnOn());

      bumpAuthGeneration();
      env.accountKey = 'b'; // the next account has them off too
      view.rerender(dialog());
      expect(await title()).toBeVisible();
      await act(async () => release(answerPut()));

      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText(isTitle)).toBeVisible();
      expect(turnOn()).toBeEnabled();
      expect(create()).toBeDisabled();
    },
  );

  it('a session change while turning on: nothing is said, and the button is there again', async () => {
    let release: (response: Response) => void = () => undefined;
    put.mockImplementation(() => new Promise<Response>((resolve) => (release = resolve)));
    const user = userEvent.setup();
    renderCreate();
    await title();
    await user.click(turnOn());

    bumpAuthGeneration();
    await act(async () => release(json({ preferences: PREFERENCES, cancelledReminders: 0 })));

    expect(screen.queryByRole('status')).toBeNull();
    expect(turnOn()).toBeEnabled();
    expect(create()).toBeDisabled();
  });

  it('has no violation off, and with the failure', async () => {
    put.mockImplementation(async () => json({ code: 'INTERNAL_ERROR', context: {} }, 500));
    const user = userEvent.setup();
    const { baseElement } = renderCreate();
    await title();
    expect(await axe(baseElement)).toHaveNoViolations();

    await user.click(turnOn());
    await screen.findByRole('alert');

    expect(await axe(baseElement)).toHaveNoViolations();
  });
});

// DS-19, DS-21: the form is longer than a phone's window and its errors stand above the button that
// brings them, so an error that appears is scrolled into view, each time it appears.
describe('ReminderDialog, an error comes into view', () => {
  /** jsdom scrolls nothing: the stub records what was asked into view, and goes with the test. */
  function watchScrolling() {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = function (this: Element, options) {
      scrolled(this, options);
    };
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });
    return scrolled;
  }

  /**
   * The last thing scrolled holds `alert`: the least movement that shows it, and no `behavior`, so
   * nothing glides for a person who asked for less motion.
   */
  function expectShown(scrolled: ReturnType<typeof watchScrolling>, alert: HTMLElement) {
    const [element, options] = scrolled.mock.lastCall as [Element, unknown];
    expect(element).toContainElement(alert);
    expect(options).toEqual({ block: 'nearest' });
  }

  async function refuseCreate(error: unknown) {
    env.createReminder.mockRejectedValue(error);
    const scrolled = watchScrolling();
    const user = userEvent.setup();
    renderCreate();
    await user.click(create());
    return { scrolled, user };
  }

  async function refuseChange(error: unknown) {
    env.updateReminder.mockRejectedValue(error);
    const scrolled = watchScrolling();
    const user = userEvent.setup();
    renderWithProviders(
      <ReminderDialog
        mode="edit"
        reminder={reminderRecord()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: '3 dias' }));
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    return { scrolled, user };
  }

  const REFUSALS: [string, () => unknown, RegExp][] = [
    [
      'the 24-hour limit',
      () => new ApiError('REMINDER_DAILY_LIMIT_REACHED', { limit: 50 }, 409),
      /criados em 24 horas/,
    ],
    [
      'the limit of scheduled reminders',
      () => new ApiError('REMINDER_LIMIT_REACHED', { limit: 100 }, 409),
      /100 lembretes agendados/,
    ],
    [
      'a repeated reminder',
      () => new ApiError('REMINDER_DUPLICATE', {}, 409),
      /Você já tem um lembrete igual/,
    ],
    [
      'the rate limit',
      () => new ApiError('TOO_MANY_REQUESTS', {}, 429),
      /Muitas solicitações em pouco tempo/,
    ],
    ['a failure with no reason of its own', () => new TypeError('fetch failed'), /./],
  ];

  describe.each([
    ['creating', refuseCreate],
    ['changing the lead time', refuseChange],
  ])('%s', (_mode, refuse) => {
    it.each(REFUSALS)('shows %s, announced once', async (_why, error, message) => {
      const { scrolled } = await refuse(error());

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(message);
      expectShown(scrolled, alert);
      // one live region: nothing around it would say the same words again
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(
        alert.parentElement?.closest('[aria-live], [role="alert"], [role="status"]'),
      ).toBeNull();
    });
  });

  it('shows the same error again when the person presses again, and leaves the focus on the button', async () => {
    const { scrolled, user } = await refuseCreate(new ApiError('REMINDER_DUPLICATE', {}, 409));
    const first = await screen.findByRole('alert');
    expect(create()).toHaveFocus();
    let refuseAgain: () => void = () => undefined;
    env.createReminder.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          refuseAgain = () => reject(new ApiError('REMINDER_DUPLICATE', {}, 409));
        }),
    );
    scrolled.mockClear();

    await user.click(create());

    // gone while asking again, so it is a new one that is announced, once
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => refuseAgain());
    const second = await screen.findByRole('alert');
    expect(second).not.toBe(first);
    expect(scrolled).toHaveBeenCalledTimes(1);
    expectShown(scrolled, second);
    expect(screen.getByRole('button', { name: 'Criar lembrete' })).toHaveFocus();
  });

  it('shows the whole notice when a create is refused because the e-mails are off', async () => {
    const { scrolled } = await refuseCreate(new ApiError('REMINDER_EMAILS_OFF', {}, 409));

    const turnOn = await screen.findByRole('button', { name: 'Ligar lembretes por e-mail' });
    await waitFor(() => expect(turnOn).toHaveFocus());
    // the words and the button, not only the button the focus brings
    const [element, options] = scrolled.mock.lastCall as [Element, unknown];
    expect(element).toContainElement(turnOn);
    expect(element).toContainElement(screen.getByText('Ligue para criar este lembrete.'));
    expect(options).toEqual({ block: 'nearest' });
    // said by the focus on the described button: no live region as well (DS-21)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows the notice when the refusal comes after the read has already answered off', async () => {
    let answerRead: (response: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answerRead = resolve))),
    );
    let refuse: () => void = () => undefined;
    env.createReminder.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          refuse = () => reject(new ApiError('REMINDER_EMAILS_OFF', {}, 409));
        }),
    );
    const scrolled = watchScrolling();
    const user = userEvent.setup();
    renderCreate();
    // pressed before the preference was read
    await user.click(create());
    await act(async () =>
      answerRead(answer(withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', false))),
    );
    const turnOn = screen.getByRole('button', { name: 'Ligar lembretes por e-mail' });
    expect(scrolled).not.toHaveBeenCalled();

    await act(async () => refuse());

    expect(turnOn).toHaveFocus();
    expect(scrolled).toHaveBeenCalledTimes(1);
    const [element, options] = scrolled.mock.lastCall as [Element, unknown];
    expect(element).toContainElement(turnOn);
    expect(element).toContainElement(screen.getByText('Ligue para criar este lembrete.'));
    expect(options).toEqual({ block: 'nearest' });
  });

  it('does not scroll for the notice the form opens with', async () => {
    vi.stubGlobal('fetch', vi.fn(fetchWithReminderEmails(false)));
    const scrolled = watchScrolling();
    renderCreate();

    await screen.findByRole('button', { name: 'Ligar lembretes por e-mail' });
    await act(async () => undefined);

    expect(scrolled).not.toHaveBeenCalled();
  });

  it('shows why the e-mails could not be turned on (state 9)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(fetchWithReminderEmails(false, async () => json({ code: 'INTERNAL_ERROR' }, 500))),
    );
    const scrolled = watchScrolling();
    const user = userEvent.setup();
    renderCreate();

    await user.click(await screen.findByRole('button', { name: 'Ligar lembretes por e-mail' }));

    expectShown(scrolled, await screen.findByRole('alert'));
  });

  it('shows it again when turning them on fails again', async () => {
    let answerSave: (response: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        fetchWithReminderEmails(
          false,
          () => new Promise<Response>((resolve) => (answerSave = resolve)),
        ),
      ),
    );
    const scrolled = watchScrolling();
    const user = userEvent.setup();
    renderCreate();
    const turnOn = await screen.findByRole('button', { name: 'Ligar lembretes por e-mail' });

    for (const times of [1, 2]) {
      await user.click(turnOn);
      // gone while asking again, so it is a new one that is announced
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await act(async () => answerSave(json({ code: 'INTERNAL_ERROR' }, 500)));

      expectShown(scrolled, await screen.findByRole('alert'));
      expect(scrolled).toHaveBeenCalledTimes(times);
    }
  });
});
