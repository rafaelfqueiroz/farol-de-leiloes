import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { fakeBff, refusal } from '@/app/components/support/support-test-support';
import { axe, renderWithProviders as render } from '@/test/render';
import AccountRecordPage from './AccountRecordPage';
import CloseAccountDialog from './CloseAccountDialog';

// SPEC-009 BR-009-22 (frame "Encerrar e apagar conta desativada", #201): an admin closes a
// deactivated account when its holder asked.
// The dialog's own rules are tested on the dialog alone, and a field is set with ONE change
// event: typing key by key into the dialog inside the whole page re-renders both on every key.
const env = vi.hoisted(() => ({ auth: { user: { _id: 'admin-1' } } }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const ID = '64b7f0000000000000000a01';
const EMAIL = 'joana.ficticia@example.test';
const RECORD = `GET /api/admin/accounts/${ID}`;
const CLOSE = `POST /api/admin/accounts/${ID}/close`;
const ASKED = 'Titular pediu a exclusão por e-mail ao suporte, do endereço cadastrado.';
const UNKNOWN_OUTCOME =
  'Não foi possível confirmar se a conta foi encerrada. Confira o status antes de tentar de novo.';
/**
 * All the alert reads out, title first (DS-21): a refusal says the closure failed; an unknown
 * outcome only that it could not be confirmed.
 */
const alertReads = (text: string) =>
  `${
    text === UNKNOWN_OUTCOME
      ? 'Não foi possível confirmar o encerramento'
      : 'Não foi possível encerrar a conta'
  }${text}`;

const record = (over: Record<string, unknown> = {}) => ({
  id: ID,
  name: 'Joana Ficticia',
  email: EMAIL,
  phone: null,
  createdAt: '2026-03-05T13:12:00.000Z',
  signInMethods: ['password'],
  emailConfirmed: true,
  status: 'deactivated',
  personas: ['searcher'],
  offices: [],
  plan: null,
  history: [
    {
      action: 'deactivated',
      adminId: 'a',
      adminName: 'Admin Ficticio',
      reason: 'Suspeita de acesso indevido.',
      at: '2026-11-10T17:05:00.000Z',
    },
  ],
  ...over,
});

let bff: ReturnType<typeof fakeBff>;

beforeEach(() => {
  env.auth = { user: { _id: 'admin-1' } };
  bff = fakeBff({
    [RECORD]: { body: record() },
    'GET /api/plans': { body: { items: [{ code: 'pro', name: 'Profissional' }] } },
    [CLOSE]: { body: { id: ID, status: 'closed' } },
  });
});

afterEach(() => vi.unstubAllGlobals());

const page = (scheme: 'light' | 'dark' = 'light') =>
  render(
    <main>
      <AccountRecordPage id={ID} />
    </main>,
    { scheme },
  );
const loaded = () => screen.findByRole('heading', { level: 1, name: 'Joana Ficticia' });
const posts = () => bff.calls.filter((call) => call.method === 'POST');
const recordReads = () => bff.calls.filter((call) => `${call.method} ${call.path}` === RECORD);

/** The dialog alone, open, with what it tells the page. */
function renderDialog({
  plan = null,
  scheme = 'light',
}: { plan?: { status: string } | null; scheme?: 'light' | 'dark' } = {}) {
  // the page answers a failure with what reading the record again told it
  const told = { onClose: vi.fn(), onDone: vi.fn(), onFailed: vi.fn(async () => 'read' as const) };
  render(
    <CloseAccountDialog
      account={{ id: ID, name: 'Joana Ficticia', email: EMAIL, plan }}
      {...told}
    />,
    { scheme },
  );
  return {
    ...told,
    user: userEvent.setup({ delay: null }),
    dialog: screen.getByRole('alertdialog'),
  };
}

/** The dialog as the admin opens it, from the loaded record. */
async function openFromRecord() {
  const user = userEvent.setup({ delay: null });
  page();
  await loaded();
  await user.click(screen.getByRole('button', { name: 'Encerrar e apagar conta' }));
  return { user, dialog: screen.getByRole('alertdialog') };
}

const reasonField = (dialog: HTMLElement) =>
  within(dialog).getByRole('textbox', { name: 'Como a pessoa pediu (obrigatório)' });
const emailField = (dialog: HTMLElement) =>
  within(dialog).getByRole('textbox', { name: 'Digite o e-mail da conta para confirmar' });
const tick = (dialog: HTMLElement) =>
  within(dialog).getByRole('checkbox', {
    name: 'Confirmei que o pedido veio do e-mail cadastrado da conta.',
  });
const confirmButton = (dialog: HTMLElement, name = 'Encerrar e apagar conta') =>
  within(dialog).getByRole('button', { name });

const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

/** The elements a control is described by: its help or its field error. */
const descriptionsOf = (control: HTMLElement) =>
  (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id) as HTMLElement);

const comesBefore = (first: HTMLElement, second: HTMLElement) =>
  Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

async function fillAll(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  fill(reasonField(dialog), ASKED);
  await user.click(tick(dialog));
  fill(emailField(dialog), EMAIL);
}

describe('BR-009-22: the action on the record', () => {
  it('a deactivated account offers "Encerrar e apagar conta" beside "Reativar conta"', async () => {
    page();
    await loaded();

    expect(screen.getByRole('button', { name: 'Reativar conta' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Encerrar e apagar conta' })).toBeVisible();
  });

  it.each(['active', 'closed'])('a %s account does not offer it', async (status) => {
    bff.routes[RECORD] = { body: record({ status }) };
    page();
    await loaded();

    expect(
      screen.queryByRole('button', { name: 'Encerrar e apagar conta' }),
    ).not.toBeInTheDocument();
  });

  it('opens the confirmation with the account and the plan of the record, and "Cancelar" sends nothing', async () => {
    bff.routes[RECORD] = { body: record({ plan: { code: 'pro', status: 'ACTIVE' } }) };
    const { user, dialog } = await openFromRecord();

    expect(
      screen.getByRole('alertdialog', { name: 'Encerrar e apagar a conta de Joana Ficticia?' }),
    ).toBe(dialog);
    expect(dialog).toHaveTextContent(EMAIL);
    expect(within(dialog).getByText('Esta conta tem uma assinatura')).toBeVisible();

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    expect(posts()).toEqual([]);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('after the closure, confirms it and reads the record again: the action and the dialog are gone', async () => {
    const { user, dialog } = await openFromRecord();
    await fillAll(user, dialog);
    bff.routes[RECORD] = { body: record({ status: 'closed' }) };

    await user.click(confirmButton(dialog));

    expect(
      await screen.findByText('Conta encerrada. Os dados serão apagados em até 30 dias.'),
    ).toBeVisible();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Encerrar e apagar conta' }),
    ).not.toBeInTheDocument();
  });

  it('after a refusal, reads the record again behind the open dialog', async () => {
    bff.routes[CLOSE] = refusal('ACCOUNT_STATE_CONFLICT', 409);
    const { user, dialog } = await openFromRecord();
    await fillAll(user, dialog);

    await user.click(confirmButton(dialog));

    await within(dialog).findByRole('alert');
    expect(recordReads()).toHaveLength(2);
  });
});

describe('BR-009-22: after a failed request, the record says what happened', () => {
  const CLOSED_TOAST = 'Conta encerrada. Os dados serão apagados em até 30 dias.';
  const closedByAdmin = () =>
    record({
      status: 'closed',
      history: [
        {
          action: 'closed',
          adminId: 'a',
          adminName: 'Admin Ficticio',
          reason: ASKED,
          at: '2026-12-22T18:40:00.000Z',
        },
      ],
    });
  const unreachable = () => {
    throw new TypeError('Failed to fetch');
  };
  const top = () =>
    screen.getByRole('heading', { level: 1, name: 'Joana Ficticia' }).closest('[tabindex="-1"]');

  /** The same end, whether the request succeeded or only its answer was lost. */
  async function expectClosedRecord() {
    expect(await screen.findByText(CLOSED_TOAST)).toBeVisible();
    // announced politely (DS-21)
    expect(screen.getByText(CLOSED_TOAST).closest('[role="status"]')).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(
      screen.getByText('Conta encerrada por um administrador, a pedido da pessoa'),
    ).toBeVisible();
    expect(screen.getByRole('region', { name: 'Histórico da conta' })).toHaveTextContent(ASKED);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() => expect(top()).toHaveFocus());
  }

  async function send() {
    const opened = await openFromRecord();
    await fillAll(opened.user, opened.dialog);
    return opened;
  }

  it('a success moves focus to the top of the record and says so', async () => {
    const { user, dialog } = await send();
    bff.routes[RECORD] = { body: closedByAdmin() };

    await user.click(confirmButton(dialog));

    await expectClosedRecord();
  });

  it.each([
    ['an unknown outcome', refusal('INTERNAL_ERROR', 500)],
    ['a state conflict', refusal('ACCOUNT_STATE_CONFLICT', 409)],
    ['any other refusal', refusal('TOO_MANY_REQUESTS', 429)],
  ])('%s, then a record that reads closed: ends as a success does', async (_label, answer) => {
    const { user, dialog } = await send();
    bff.routes[CLOSE] = answer;
    bff.routes[RECORD] = { body: closedByAdmin() };

    await user.click(confirmButton(dialog));

    await expectClosedRecord();
  });

  it('shows no error while the record is being read again', async () => {
    const { user, dialog } = await send();
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    let finish!: () => void;
    bff.routes[RECORD] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ body: closedByAdmin() });
      });

    await user.click(confirmButton(dialog));
    await waitFor(() => expect(recordReads()).toHaveLength(2));

    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(confirmButton(dialog, 'Encerrando…')).toHaveAttribute('aria-busy', 'true');
    await act(async () => finish());
    await expectClosedRecord();
  });

  it.each([
    ['an unknown outcome', refusal('INTERNAL_ERROR', 500), UNKNOWN_OUTCOME],
    [
      // the conflict text says the screen was updated: it was not, and the account may be closed
      'a state conflict',
      refusal('ACCOUNT_STATE_CONFLICT', 409),
      UNKNOWN_OUTCOME,
    ],
    [
      'a refusal that says nothing changed',
      refusal('TOO_MANY_REQUESTS', 429),
      'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.',
    ],
  ])(
    '%s, then a record that cannot be read: the dialog stays with everything typed',
    async (_label, answer, text) => {
      const { user, dialog } = await send();
      bff.routes[CLOSE] = answer;
      bff.routes[RECORD] = unreachable;

      await user.click(confirmButton(dialog));

      const alert = await within(dialog).findByRole('alert');
      expect(alert.textContent).toBe(alertReads(text));
      expect(screen.getByRole('alertdialog')).toBe(dialog);
      expect(screen.queryByText('Não conseguimos carregar a conta')).not.toBeInTheDocument();
      expect(reasonField(dialog)).toHaveValue(ASKED);
      expect(tick(dialog)).toBeChecked();
      expect(emailField(dialog)).toHaveValue(EMAIL);
      expect(confirmButton(dialog)).toBeEnabled();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
      expect(screen.queryByText(CLOSED_TOAST)).not.toBeInTheDocument();
    },
  );

  it('a retry that finds the account already closed ends as a success does', async () => {
    const { user, dialog } = await send();
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    bff.routes[RECORD] = unreachable;
    await user.click(confirmButton(dialog));
    await within(dialog).findByRole('alert');
    bff.routes[CLOSE] = refusal('ACCOUNT_STATE_CONFLICT', 409);
    bff.routes[RECORD] = { body: closedByAdmin() };

    await user.click(confirmButton(dialog));

    await expectClosedRecord();
  });

  it.each([
    [
      'is now closed',
      () => ({ body: closedByAdmin() }),
      'Conta encerrada por um administrador, a pedido da pessoa',
    ],
    ['still cannot be read', unreachable, 'Não conseguimos carregar a conta'],
  ])(
    '"Cancelar" after an unread record reads it again, so no old status stays: it %s',
    async (_label, answer, shown) => {
      const { user, dialog } = await send();
      // a refusal: only the record that could not be read makes "Cancelar" read it again
      bff.routes[CLOSE] = refusal('TOO_MANY_REQUESTS', 429);
      bff.routes[RECORD] = unreachable;
      await user.click(confirmButton(dialog));
      await within(dialog).findByRole('alert');
      bff.routes[RECORD] = answer;

      await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

      expect(await screen.findByText(shown)).toBeVisible();
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      // the actions went with the old status: focus does not fall to the page (DS-21)
      if (answer !== unreachable) await waitFor(() => expect(top()).toHaveFocus());
      expect(screen.queryByText(CLOSED_TOAST)).not.toBeInTheDocument();
    },
  );

  it('"Cancelar" after an unknown outcome reads the record again: the closure may have landed since', async () => {
    const { user, dialog } = await send();
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    await user.click(confirmButton(dialog));
    await within(dialog).findByRole('alert');
    bff.routes[RECORD] = { body: closedByAdmin() };

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    expect(
      await screen.findByText('Conta encerrada por um administrador, a pedido da pessoa'),
    ).toBeVisible();
    expect(recordReads()).toHaveLength(3);
  });

  it('keeps the dialog when the record answers in a shape the screen does not know', async () => {
    const { user, dialog } = await send();
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    bff.routes[RECORD] = { body: { id: ID } };

    await user.click(confirmButton(dialog));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(alertReads(UNKNOWN_OUTCOME));
    expect(screen.getByRole('alertdialog')).toBe(dialog);
    expect(reasonField(dialog)).toHaveValue(ASKED);
    expect(screen.queryByText('Não conseguimos carregar a conta')).not.toBeInTheDocument();
  });

  it('stops waiting for the record after 10 seconds and gives the dialog back', async () => {
    const { dialog } = await send();
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    const answered = bff.fetchMock.getMockImplementation() as typeof fetch;
    // the record read never answers on its own: only giving up on it ends it
    bff.fetchMock.mockImplementation((path, init) =>
      init?.method === 'POST'
        ? answered(path, init)
        : new Promise((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('', 'AbortError')),
            ),
          ),
    );
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });

    fireEvent.click(confirmButton(dialog));
    await act(() => vi.advanceTimersByTimeAsync(9_999));

    expect(confirmButton(dialog, 'Encerrando…')).toHaveAttribute('aria-busy', 'true');
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(alertReads(UNKNOWN_OUTCOME));
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeEnabled();
    expect(reasonField(dialog)).toHaveValue(ASKED);
  });

  it('after "Cancelar", opens no dialog until the record has been read again', async () => {
    const { user, dialog } = await send();
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    await user.click(confirmButton(dialog));
    await within(dialog).findByRole('alert');
    let finish!: () => void;
    bff.routes[RECORD] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ body: record() });
      });
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    const opener = screen.getByRole('button', { name: 'Encerrar e apagar conta' });

    // held back, not removed: focus stays on the button that opened the dialog
    expect(opener).toHaveFocus();
    for (const name of ['Reativar conta', 'Encerrar e apagar conta']) {
      const action = screen.getByRole('button', { name });
      expect(action).toHaveAttribute('aria-disabled', 'true');
      // DS-17: and it looks it, not only to a screen reader
      expect(action).toHaveStyle({ cursor: 'default' });
      await user.click(action);
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    }

    await act(async () => finish());
    expect(opener).not.toHaveAttribute('aria-disabled');
    await user.click(opener);
    expect(screen.getByRole('alertdialog')).toBeVisible();
  });

  it('a refusal after an unknown outcome stays "not known" until the record is read', async () => {
    const limited = 'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.';
    const { user, dialog } = await send();
    const alertAfterSending = async () => {
      await user.click(confirmButton(dialog));
      return within(dialog).findByRole('alert');
    };
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    bff.routes[RECORD] = unreachable;
    await alertAfterSending();
    bff.routes[CLOSE] = refusal('TOO_MANY_REQUESTS', 429);

    // the first attempt may have closed the account, and nothing has said otherwise
    expect(await alertAfterSending()).toHaveTextContent(alertReads(UNKNOWN_OUTCOME));

    bff.routes[RECORD] = { body: record() };
    expect(await alertAfterSending()).toHaveTextContent(alertReads(limited));
    bff.routes[RECORD] = unreachable;
    expect(await alertAfterSending()).toHaveTextContent(alertReads(limited));
  });

  it('after "Cancelar", gives up on the record after 10 seconds and says it could not load', async () => {
    const { user, dialog } = await send();
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    await user.click(confirmButton(dialog));
    await within(dialog).findByRole('alert');
    bff.fetchMock.mockImplementation(
      (_path, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))),
        ),
    );
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await act(() => vi.advanceTimersByTimeAsync(10_000));

    expect(screen.getByText('Não conseguimos carregar a conta')).toBeVisible();
  });

  it('a conflict nobody could check keeps a later refusal "not known" too', async () => {
    const { user, dialog } = await send();
    bff.routes[RECORD] = unreachable;
    bff.routes[CLOSE] = refusal('ACCOUNT_STATE_CONFLICT', 409);
    await user.click(confirmButton(dialog));
    await within(dialog).findByRole('alert');
    bff.routes[CLOSE] = refusal('TOO_MANY_REQUESTS', 429);

    await user.click(confirmButton(dialog));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(alertReads(UNKNOWN_OUTCOME));
  });

  it('"Cancelar" after a failure the record was read for does not read it again', async () => {
    const { user, dialog } = await send();
    bff.routes[CLOSE] = refusal('TOO_MANY_REQUESTS', 429);
    await user.click(confirmButton(dialog));
    await within(dialog).findByRole('alert');

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    expect(recordReads()).toHaveLength(2);
  });
});

describe('BR-009-22: the confirmation (DS-27)', () => {
  it('names the account and says what changes, what stays and that it cannot be undone', () => {
    const { dialog } = renderDialog();

    expect(dialog).toHaveTextContent(
      'Você vai encerrar esta conta e apagar os dados dela, a pedido da pessoa:',
    );
    expect(dialog).toHaveTextContent(EMAIL);
    expect(dialog).toHaveTextContent(
      'A pessoa não entra mais, por nenhum método. A conta é encerrada agora, para sempre.',
    );
    expect(dialog).toHaveTextContent('Os dados pessoais são apagados em até 30 dias.');
    expect(dialog).toHaveTextContent(
      'O histórico guarda quem encerrou e quando. O texto do pedido é apagado junto com a conta.',
    );
    expect(dialog).toHaveTextContent('Não dá para desfazer nem reativar.');
  });

  it('describes its three controls and opens on "Cancelar"', () => {
    const { dialog } = renderDialog();

    expect(reasonField(dialog)).toHaveAccessibleDescription(
      /^De 3 a 500 caracteres\. Fica no histórico até a conta ser apagada\. Não escreva dados de outras pessoas\.\s*0 de 500$/,
    );
    expect(emailField(dialog)).toHaveAccessibleDescription('Evita encerrar a conta errada.');
    expect(tick(dialog)).not.toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
  });

  it('gives an example of how the request may have arrived', () => {
    const { dialog } = renderDialog();

    expect(reasonField(dialog)).toHaveAttribute(
      'placeholder',
      'Ex.: e-mail ao suporte em 22/12/2026, do endereço cadastrado.',
    );
  });

  it('marks each of the three field errors with an icon, never the colour alone (DS-10)', async () => {
    const { user, dialog } = renderDialog();

    await user.click(confirmButton(dialog));

    for (const control of [reasonField(dialog), tick(dialog), emailField(dialog)]) {
      const icons = descriptionsOf(control).flatMap((description) => [
        ...description.querySelectorAll('[data-testid="ErrorOutlineOutlinedIcon"]'),
      ]);
      expect(icons).toHaveLength(1);
    }
  });

  it.each([
    ['the wrong e-mail', true, 'outra@example.test', 'O e-mail digitado não é o desta conta.'],
    ['the missing tick', false, EMAIL, 'Confirme antes de continuar.'],
  ])(
    'announces %s: nothing is sent, and focus stays put (DS-21)',
    async (_l, ticked, typed, text) => {
      const { user, dialog } = renderDialog();
      fill(reasonField(dialog), ASKED);
      if (ticked) await user.click(tick(dialog));
      fill(emailField(dialog), typed);

      await user.click(confirmButton(dialog));

      expect(within(dialog).getByRole('alert')).toHaveTextContent(text);
      expect(posts()).toEqual([]);
    },
  );

  it.each(['light', 'dark'] as const)('passes axe (%s)', async (scheme) => {
    const { dialog } = renderDialog({ scheme });

    expect(await axe(dialog)).toHaveNoViolations();
  });

  it.each(['', 'ab', '  ab  ', 'a'.repeat(501)])(
    'sends nothing for the request text %j, and says so at the field',
    async (text) => {
      const { user, dialog } = renderDialog();
      fill(reasonField(dialog), text);
      await user.click(tick(dialog));
      fill(emailField(dialog), EMAIL);

      await user.click(confirmButton(dialog));

      expect(reasonField(dialog)).toHaveAccessibleDescription(
        /Informe como o pedido chegou, de 3 a 500 caracteres\./,
      );
      expect(posts()).toEqual([]);
    },
  );

  it('sends nothing without the tick, and asks to confirm', async () => {
    const { user, dialog } = renderDialog();
    fill(reasonField(dialog), ASKED);
    fill(emailField(dialog), EMAIL);

    await user.click(confirmButton(dialog));

    expect(tick(dialog)).toHaveAccessibleDescription('Confirme antes de continuar.');
    expect(posts()).toEqual([]);
  });

  it.each(['', 'outra@example.test', 'joana.ficticia@example'])(
    'sends nothing for the typed e-mail %j: it is not the account’s',
    async (typed) => {
      const { user, dialog } = renderDialog();
      fill(reasonField(dialog), ASKED);
      await user.click(tick(dialog));
      fill(emailField(dialog), typed);

      await user.click(confirmButton(dialog));

      expect(emailField(dialog)).toHaveAccessibleDescription(
        /O e-mail digitado não é o desta conta\./,
      );
      expect(posts()).toEqual([]);
    },
  );

  it('sends the request as one line and the e-mail as typed, and stays busy until the answer', async () => {
    let finish!: () => void;
    bff.routes[CLOSE] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ body: { id: ID, status: 'closed' } });
      });
    const { user, dialog, onDone, onFailed } = renderDialog();
    fill(reasonField(dialog), 'Pedido por e-mail\ndo endereço cadastrado ');
    await user.click(tick(dialog));
    fill(emailField(dialog), ` ${EMAIL.toUpperCase()} `);

    await user.click(confirmButton(dialog));

    expect(confirmButton(dialog, 'Encerrando…')).toHaveAttribute('aria-busy', 'true');
    expect(reasonField(dialog)).toBeDisabled();
    expect(emailField(dialog)).toBeDisabled();
    expect(tick(dialog)).toBeDisabled();
    expect(posts()[0]?.body).toEqual({
      reason: 'Pedido por e-mail do endereço cadastrado',
      confirmEmail: EMAIL.toUpperCase(),
    });
    expect(onDone).not.toHaveBeenCalled();

    await act(async () => finish());

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onFailed).not.toHaveBeenCalled();
  });

  /** Sends the filled dialog and waits for the failure it shows. */
  async function sendAndFail(answer?: () => void) {
    const told = renderDialog();
    await fillAll(told.user, told.dialog);
    answer?.();
    await told.user.click(confirmButton(told.dialog));
    return { ...told, alert: await within(told.dialog).findByRole('alert') };
  }

  /** The failure is inside the dialog and announced, and nothing typed is lost. */
  function expectKept(
    { dialog, alert, onDone, onFailed }: Awaited<ReturnType<typeof sendAndFail>>,
    text: string,
  ) {
    // the frame puts it after what the dialog says and above the fields
    expect(comesBefore(within(dialog).getByRole('list'), alert)).toBe(true);
    expect(comesBefore(alert, reasonField(dialog))).toBe(true);
    expect(alert.textContent).toBe(alertReads(text));
    expect(reasonField(dialog)).toHaveValue(ASKED);
    expect(reasonField(dialog)).toBeEnabled();
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  }

  // the server answered and nothing changed: each refusal says its own thing
  it.each([
    [
      'ACCOUNT_STATE_CONFLICT',
      409,
      'A conta mudou de estado enquanto você confirmava. Atualizamos a tela. Confira o status e tente de novo, se ainda fizer sentido.',
    ],
    ['ACCOUNT_EMAIL_MISMATCH', 400, 'O e-mail digitado não é o desta conta.'],
    [
      'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER',
      409,
      'Esta conta é titular de um escritório em que outra pessoa da equipe tem a conta ativa. Antes de encerrar, a titularidade precisa passar para uma pessoa ativa da equipe. Quem faz essa troca é o operador da plataforma, depois que o suporte confirma o pedido.',
    ],
    [
      'VALIDATION_FAILED',
      400,
      'Alguns campos estão inválidos. Revise os dados informados e tente novamente.',
    ],
    [
      'BAD_REQUEST',
      400,
      'Não foi possível processar a solicitação. Revise os dados e tente novamente.',
    ],
    [
      'PAYLOAD_TOO_LARGE',
      413,
      'O conteúdo enviado é grande demais. Reduza o tamanho e tente novamente.',
    ],
    [
      'TOO_MANY_REQUESTS',
      429,
      'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.',
    ],
    ['UNAUTHENTICATED', 401, 'Sua sessão expirou. Entre novamente para continuar.'],
    ['FORBIDDEN', 403, 'Você não tem permissão para fazer isso.'],
    ['EMAIL_VERIFICATION_REQUIRED', 403, 'Confirme seu e-mail para continuar.'],
    [
      'TERMS_ACCEPTANCE_REQUIRED',
      403,
      'Há uma nova versão dos Termos de Uso ou da Política de Privacidade. Aceite-a para continuar usando a sua conta.',
    ],
    [
      'CANNOT_DEACTIVATE_OWN_ACCOUNT',
      403,
      'Você não pode desativar a conta com a qual está conectado.',
    ],
    ['NOT_FOUND', 404, 'Não encontramos o que você procurou.'],
  ])(
    'shows the refusal %s (%i) in its own words and keeps the text',
    async (code, status, text) => {
      bff.routes[CLOSE] = refusal(code, status);

      expectKept(await sendAndFail(), text);
    },
  );

  const respondsWith = (status: number, body: string) => () =>
    bff.fetchMock.mockResolvedValueOnce(new Response(body, { status }));
  const rejectsWith = (error: Error) => () => bff.fetchMock.mockRejectedValueOnce(error);
  const answersWith = (code: string, status: number) => () => {
    bff.routes[CLOSE] = refusal(code, status);
  };

  // no definite answer: the account may or may not be closed, so the dialog claims neither
  it.each([
    ['a network failure', rejectsWith(new TypeError('Failed to fetch'))],
    ['a timeout', rejectsWith(new DOMException('timed out', 'TimeoutError'))],
    ['a server fault', answersWith('INTERNAL_ERROR', 500)],
    ['a backend the BFF cannot reach', answersWith('BACKEND_UNAVAILABLE', 502)],
    ['a gateway page', respondsWith(504, '<html>Gateway Time-out</html>')],
    ['a 4xx that is not an API answer', respondsWith(413, '<html>Too large</html>')],
    ['a success whose body cannot be read', respondsWith(200, '{"id":')],
    ['a code this screen does not know', answersWith('SOMETHING_NEW', 409)],
    ['a refusal code under a 5xx', answersWith('TOO_MANY_REQUESTS', 503)],
  ])('after %s, says the outcome is not known and keeps the text', async (_label, answer) => {
    expectKept(await sendAndFail(answer), UNKNOWN_OUTCOME);
  });

  /** jsdom scrolls nothing: the stub records what was asked into view, and goes with the test. */
  function watchScrolling() {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = function (this: Element, options) {
      scrolled(this.textContent, options);
    };
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });
    return scrolled;
  }

  it('brings the failure into view: it sits above the field the admin scrolled to', async () => {
    const scrolled = watchScrolling();
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    const { user, dialog } = renderDialog();
    await fillAll(user, dialog);

    await user.click(confirmButton(dialog));
    await within(dialog).findByRole('alert');

    expect(scrolled).toHaveBeenCalledWith(alertReads(UNKNOWN_OUTCOME), { block: 'nearest' });
  });

  it('takes the failure away while trying again, then shows and announces it anew', async () => {
    const scrolled = watchScrolling();
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    const { user, dialog } = renderDialog();
    await fillAll(user, dialog);
    await user.click(confirmButton(dialog));
    await within(dialog).findByRole('alert');
    let finish!: () => void;
    bff.routes[CLOSE] = () =>
      new Promise((resolve) => {
        finish = () => resolve(refusal('INTERNAL_ERROR', 500));
      });

    await user.click(confirmButton(dialog));

    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => finish());
    expect(await within(dialog).findByRole('alert')).toBeVisible();
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it('keeps the subscription warning above the failure of a refused request', async () => {
    bff.routes[CLOSE] = refusal('INTERNAL_ERROR', 500);
    const { user, dialog } = renderDialog({ plan: { status: 'ACTIVE' } });
    await fillAll(user, dialog);

    await user.click(confirmButton(dialog));
    const alert = await within(dialog).findByRole('alert');

    expect(comesBefore(within(dialog).getByText('Esta conta tem uma assinatura'), alert)).toBe(
      true,
    );
    expect(comesBefore(alert, reasonField(dialog))).toBe(true);
  });

  it('tells the page to close it on "Cancelar", sending nothing', async () => {
    const { user, dialog, onClose } = renderDialog();

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(posts()).toEqual([]);
  });
});

describe('BR-009-22: the warning about a subscription that has not lapsed', () => {
  it.each(['PENDING', 'ACTIVE', 'PAST_DUE', 'CANCELING'])(
    'warns when the plan is %s, without blocking',
    (status) => {
      const { dialog } = renderDialog({ plan: { status } });

      const warning = within(dialog).getByText('Esta conta tem uma assinatura').closest('[role]');
      expect(warning).toHaveTextContent(
        'Encerrar a conta não cancela a assinatura. Cancele a cobrança antes de continuar, se for o caso.',
      );
      expect(confirmButton(dialog)).toBeEnabled();
    },
  );

  it.each(['light', 'dark'] as const)('passes axe with the warning (%s)', async (scheme) => {
    const { dialog } = renderDialog({ plan: { status: 'ACTIVE' }, scheme });

    expect(await axe(dialog)).toHaveNoViolations();
  });

  it.each([
    ['a lapsed subscription', { status: 'LAPSED' }],
    ['no plan', null],
    ['a status it does not know', { status: 'OUTRO' }],
  ])('does not warn for %s', (_label, plan) => {
    const { dialog } = renderDialog({ plan });

    expect(within(dialog).queryByText('Esta conta tem uma assinatura')).not.toBeInTheDocument();
  });
});

describe('BR-009-22: the closed record says who closed it', () => {
  const byAdmin = record({
    status: 'closed',
    history: [
      {
        action: 'closed',
        adminId: 'a',
        adminName: 'Admin Ficticio',
        reason: ASKED,
        at: '2026-12-22T18:40:00.000Z',
      },
    ],
  });

  it.each(['light', 'dark'] as const)(
    'by an admin: the notice says so and until when the data is erased (closing + 30 days, Brasília) (%s)',
    async (scheme) => {
      bff.routes[RECORD] = { body: byAdmin };
      const { baseElement } = page(scheme);
      await loaded();

      expect(
        screen.getByText('Conta encerrada por um administrador, a pedido da pessoa'),
      ).toBeVisible();
      expect(
        screen.getByText(
          'Os dados pessoais são apagados até 21/01/2027 (30 dias). Depois disso o e-mail pode ser usado em um novo cadastro. Esta tela só mostra o registro.',
        ),
      ).toBeVisible();
      expect(
        screen.getByText('Conta encerrada: não há o que desativar nem reativar aqui.'),
      ).toBeVisible();
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('by an admin: the erasure day is counted in Brasília time (a closure at 02:30 UTC is still the day before there)', async () => {
    bff.routes[RECORD] = {
      body: record({
        status: 'closed',
        history: [
          {
            action: 'closed',
            adminId: 'a',
            adminName: 'Admin Ficticio',
            reason: ASKED,
            at: '2026-12-22T02:30:00.000Z',
          },
        ],
      }),
    };
    page();
    await loaded();

    expect(
      screen.getByText(/Os dados pessoais são apagados até 20\/01\/2027 \(30 dias\)/),
    ).toBeVisible();
  });

  it('by an admin: the history card is "Histórico da conta" and shows the closure with who, when and the text', async () => {
    bff.routes[RECORD] = { body: byAdmin };
    page();
    await loaded();

    const history = await screen.findByRole('region', { name: 'Histórico da conta' });
    const [closure] = within(history).getAllByRole('listitem');
    expect(closure).toHaveTextContent('Encerrada');
    // the frame draws it as the account's own "Encerrada" badge: neutral, with a hollow dot
    expect(within(closure as HTMLElement).getByText('Encerrada')).toHaveAttribute(
      'data-status',
      'cancelled',
    );
    expect(closure).toHaveTextContent('por Admin Ficticio');
    expect(closure).toHaveTextContent('22/12/2026 15:40');
    expect(closure).toHaveTextContent(`Motivo: ${ASKED}`);
  });

  it('by the holder (no closure entry): the notice is the one as today, with the shorter action line', async () => {
    bff.routes[RECORD] = { body: record({ status: 'closed', history: [] }) };
    page();
    await loaded();

    expect(screen.getByText('Conta encerrada pelo titular')).toBeVisible();
    expect(
      screen.getByText(
        'O encerramento e a exclusão dos dados seguem as regras de privacidade. Esta tela só mostra o registro.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText('Conta encerrada: não há o que desativar nem reativar aqui.'),
    ).toBeVisible();
  });
});
