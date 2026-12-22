import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBff, refusal } from '@/app/components/support/support-test-support';
import { axe, renderWithProviders as render } from '@/test/render';
import AccountRecordPage from './AccountRecordPage';

// SPEC-009 BR-009-22 (frame "Encerrar e apagar conta desativada", #201): an admin closes a
// deactivated account when its holder asked.
const env = vi.hoisted(() => ({ auth: { user: { _id: 'admin-1' } } }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const ID = '64b7f0000000000000000a01';
const EMAIL = 'joana.ficticia@example.test';
const RECORD = `GET /api/admin/accounts/${ID}`;
const CLOSE = `POST /api/admin/accounts/${ID}/close`;
const ASKED = 'Titular pediu a exclusão por e-mail ao suporte, do endereço cadastrado.';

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

async function openDialog(scheme: 'light' | 'dark' = 'light') {
  const user = userEvent.setup();
  const view = page(scheme);
  await loaded();
  await user.click(screen.getByRole('button', { name: 'Encerrar e apagar conta' }));
  return { user, view, dialog: screen.getByRole('alertdialog') };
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

async function fillAll(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.type(reasonField(dialog), ASKED);
  await user.click(tick(dialog));
  await user.type(emailField(dialog), EMAIL);
}

describe('BR-009-22: the action on the record', { timeout: 30_000 }, () => {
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
});

describe('BR-009-22: the confirmation (DS-27)', { timeout: 30_000 }, () => {
  it.each(['light', 'dark'] as const)(
    'names the account, says what changes, what stays and that it cannot be undone, and passes axe (%s)',
    async (scheme) => {
      const { dialog } = await openDialog(scheme);

      expect(
        screen.getByRole('alertdialog', { name: 'Encerrar e apagar a conta de Joana Ficticia?' }),
      ).toBe(dialog);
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
      expect(reasonField(dialog)).toHaveAccessibleDescription(
        /^De 3 a 500 caracteres\. Fica no histórico até a conta ser apagada\. Não escreva dados de outras pessoas\.\s*0 de 500$/,
      );
      expect(emailField(dialog)).toHaveAccessibleDescription('Evita encerrar a conta errada.');
      expect(tick(dialog)).not.toBeChecked();
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
      expect(await axe(dialog)).toHaveNoViolations();
    },
  );

  it.each(['', 'ab', '  ab  ', 'a'.repeat(501)])(
    'sends nothing for the request text %j, and says so at the field',
    async (text) => {
      const { user, dialog } = await openDialog();
      if (text) {
        await user.click(reasonField(dialog));
        await user.paste(text);
      }
      await user.click(tick(dialog));
      await user.type(emailField(dialog), EMAIL);

      await user.click(confirmButton(dialog));

      expect(reasonField(dialog)).toHaveAccessibleDescription(
        /Informe como o pedido chegou, de 3 a 500 caracteres\./,
      );
      expect(posts()).toEqual([]);
    },
  );

  it('sends nothing without the tick, and asks to confirm', async () => {
    const { user, dialog } = await openDialog();
    await user.type(reasonField(dialog), ASKED);
    await user.type(emailField(dialog), EMAIL);

    await user.click(confirmButton(dialog));

    expect(tick(dialog)).toHaveAccessibleDescription('Confirme antes de continuar.');
    expect(posts()).toEqual([]);
  });

  it.each(['', 'outra@example.test', 'joana.ficticia@example'])(
    'sends nothing for the typed e-mail %j: it is not the account’s',
    async (typed) => {
      const { user, dialog } = await openDialog();
      await user.type(reasonField(dialog), ASKED);
      await user.click(tick(dialog));
      if (typed) await user.type(emailField(dialog), typed);

      await user.click(confirmButton(dialog));

      expect(emailField(dialog)).toHaveAccessibleDescription(
        /O e-mail digitado não é o desta conta\./,
      );
      expect(posts()).toEqual([]);
    },
  );

  it('sends the request as one line and the e-mail as typed, stays busy, then confirms and reads the record again', async () => {
    let finish!: () => void;
    bff.routes[CLOSE] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ body: { id: ID, status: 'closed' } });
      });
    const { user, dialog } = await openDialog();
    await user.type(reasonField(dialog), 'Pedido por e-mail{Enter}do endereço cadastrado ');
    await user.click(tick(dialog));
    await user.type(emailField(dialog), ` ${EMAIL.toUpperCase()} `);

    await user.click(confirmButton(dialog));

    expect(confirmButton(dialog, 'Encerrando…')).toHaveAttribute('aria-busy', 'true');
    expect(reasonField(dialog)).toBeDisabled();
    expect(emailField(dialog)).toBeDisabled();
    expect(tick(dialog)).toBeDisabled();
    expect(posts()[0]?.body).toEqual({
      reason: 'Pedido por e-mail do endereço cadastrado',
      confirmEmail: EMAIL.toUpperCase(),
    });
    bff.routes[RECORD] = {
      body: record({
        status: 'closed',
        history: [
          {
            action: 'closed',
            adminId: 'admin-1',
            adminName: 'Admin Ficticio',
            reason: ASKED,
            at: '2026-12-22T18:40:00.000Z',
          },
        ],
      }),
    };
    await act(async () => finish());

    expect(
      await screen.findByText('Conta encerrada. Os dados serão apagados em até 30 dias.'),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Encerrar e apagar conta' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it.each([
    ['a server fault', refusal('INTERNAL_ERROR', 500), 'Nada foi alterado. Tente de novo.'],
    [
      'a state conflict',
      refusal('ACCOUNT_STATE_CONFLICT', 409),
      'A conta mudou de estado enquanto você confirmava. Atualizamos a tela. Confira o status e tente de novo, se ainda fizer sentido.',
    ],
    [
      'an e-mail the server does not accept',
      refusal('ACCOUNT_EMAIL_MISMATCH', 400),
      'O e-mail digitado não é o desta conta.',
    ],
  ])(
    'shows %s inside the dialog, keeps the text and reads the record again',
    async (_label, answer, text) => {
      bff.routes[CLOSE] = answer;
      const { user, dialog } = await openDialog();
      await fillAll(user, dialog);

      await user.click(confirmButton(dialog));

      const alert = await within(dialog).findByRole('alert');
      expect(alert).toHaveTextContent('Não foi possível encerrar a conta');
      expect(alert).toHaveTextContent(text);
      expect(reasonField(dialog)).toHaveValue(ASKED);
      expect(reasonField(dialog)).toBeEnabled();
      expect(bff.calls.filter((call) => `${call.method} ${call.path}` === RECORD)).toHaveLength(2);
    },
  );

  it('closes without sending on "Cancelar"', async () => {
    const { user, dialog } = await openDialog();

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    expect(posts()).toEqual([]);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe(
  'BR-009-22: the warning about a subscription that has not lapsed',
  { timeout: 30_000 },
  () => {
    it.each(['PENDING', 'ACTIVE', 'PAST_DUE', 'CANCELING'])(
      'warns when the plan is %s, without blocking',
      async (status) => {
        bff.routes[RECORD] = { body: record({ plan: { code: 'pro', status } }) };
        const { dialog } = await openDialog();

        const warning = within(dialog).getByText('Esta conta tem uma assinatura').closest('[role]');
        expect(warning).toHaveTextContent(
          'Encerrar a conta não cancela a assinatura. Cancele a cobrança antes de continuar, se for o caso.',
        );
        expect(confirmButton(dialog)).toBeEnabled();
        expect(await axe(dialog)).toHaveNoViolations();
      },
    );

    it.each([
      ['a lapsed subscription', { code: 'pro', status: 'LAPSED' }],
      ['no plan', null],
      ['a status it does not know', { code: 'pro', status: 'OUTRO' }],
    ])('does not warn for %s', async (_label, plan) => {
      bff.routes[RECORD] = { body: record({ plan }) };
      const { dialog } = await openDialog();

      expect(within(dialog).queryByText('Esta conta tem uma assinatura')).not.toBeInTheDocument();
    });
  },
);

describe('BR-009-22: the closed record says who closed it', { timeout: 30_000 }, () => {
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
