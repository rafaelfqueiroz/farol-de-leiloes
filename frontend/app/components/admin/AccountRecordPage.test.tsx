import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBff, refusal } from '@/app/components/support/support-test-support';
import messages from '@/messages/pt-BR.json';
import { axe, renderWithProviders as render } from '@/test/render';
import AccountRecordPage from './AccountRecordPage';

// SPEC-009 BR-009-13..BR-009-19, BR-009-21 (frames "Registro", "Desativar", "Reativar", #9).
const env = vi.hoisted(() => ({ auth: { user: { _id: 'admin-1' } } }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const ID = '64b7f0000000000000000a01';
const RECORD = `GET /api/admin/accounts/${ID}`;
const DEACTIVATE = `POST /api/admin/accounts/${ID}/deactivate`;
const REACTIVATE = `POST /api/admin/accounts/${ID}/reactivate`;

const record = (over: Record<string, unknown> = {}) => ({
  id: ID,
  name: 'Joana Ficticia',
  email: 'joana.ficticia@example.test',
  phone: '+5511912345678',
  createdAt: '2026-03-05T13:12:00.000Z',
  signInMethods: ['password', 'google'],
  emailConfirmed: true,
  status: 'active',
  personas: ['advisor', 'searcher'],
  offices: [{ id: 'o1', name: 'Escritório Exemplo Ltda' }],
  plan: { code: 'e2e-profissional', status: 'ACTIVE' },
  history: [],
  ...over,
});

const HISTORY = [
  {
    action: 'deactivated',
    adminId: 'a',
    adminName: 'Admin Ficticio',
    reason: 'Pedido do titular <b>urgente</b>.',
    at: '2026-11-10T17:05:00.000Z',
  },
  {
    action: 'reactivated',
    adminId: 'b',
    adminName: null,
    reason: '',
    at: '2026-08-02T12:30:00.000Z',
  },
];

let bff: ReturnType<typeof fakeBff>;

beforeEach(() => {
  env.auth = { user: { _id: 'admin-1' } };
  bff = fakeBff({
    [RECORD]: { body: record() },
    'GET /api/plans': { body: { items: [{ code: 'e2e-profissional', name: 'Profissional' }] } },
    [DEACTIVATE]: { body: { id: ID, status: 'deactivated' } },
    [REACTIVATE]: { body: { id: ID, status: 'active' } },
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
const fact = (label: string) => {
  const term = screen.getAllByRole('term').find((candidate) => candidate.textContent === label);
  return term?.nextElementSibling?.textContent;
};

describe('BR-009-13, BR-009-21: the record', () => {
  it.each(['light', 'dark'] as const)(
    'shows exactly the ten fields, read only, with the notice about client data, and passes axe (%s)',
    async (scheme) => {
      const { baseElement } = page(scheme);
      await loaded();

      expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual([
        'Nome',
        'E-mail',
        'Telefone',
        'Criada em',
        'Formas de entrar',
        'E-mail confirmado',
        'Status',
        'Perfis (personas)',
        'Escritórios',
        'Plano e assinatura',
      ]);
      expect(fact('Telefone')).toBe('(11) 91234-5678');
      expect(fact('Criada em')).toBe('05/03/2026 10:12 (horário de Brasília)');
      expect(fact('Formas de entrar')).toBe('E-mail e senha, Google');
      expect(fact('E-mail confirmado')).toBe('Sim');
      expect(fact('Status')).toBe('Ativa');
      expect(fact('Perfis (personas)')).toBe('Assessor, Buscador');
      expect(fact('Escritórios')).toBe('Escritório Exemplo Ltda');
      expect(await screen.findByText('Profissional · Assinatura ativa')).toBeVisible();
      expect(screen.getByText(/Dados dos clientes nunca aparecem aqui\./)).toBeVisible();
      expect(screen.getByText('Esta conta nunca foi desativada.')).toBeVisible();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /editar|salvar/i })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Voltar para a busca' })).toHaveAttribute(
        'href',
        '/admin/accounts',
      );
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('words what is missing: no phone, method, persona, office or plan; an unknown plan keeps its code', async () => {
    bff.routes[RECORD] = {
      body: record({
        phone: null,
        signInMethods: [],
        emailConfirmed: false,
        personas: [],
        offices: [],
        plan: null,
      }),
    };
    page();
    await loaded();

    expect(fact('Telefone')).toBe('Não informado');
    expect(fact('Formas de entrar')).toBe('Nenhum');
    expect(fact('E-mail confirmado')).toBe('Não');
    expect(fact('Perfis (personas)')).toBe('Nenhum');
    expect(fact('Escritórios')).toBe('Nenhum');
    expect(fact('Plano e assinatura')).toBe('Sem plano');
    expect(bff.calls.some((call) => call.path === '/api/plans')).toBe(false);
  });

  it('shows a subscription status it does not know as stored', async () => {
    bff.routes[RECORD] = { body: record({ plan: { code: 'e2e-profissional', status: 'OUTRO' } }) };
    page();
    await loaded();

    expect(await screen.findByText('Profissional · OUTRO')).toBeVisible();
  });

  it('shows the plan code when the catalogue does not offer it', async () => {
    bff.routes['GET /api/plans'] = { body: { items: [] } };
    bff.routes[RECORD] = { body: record({ plan: { code: 'old-plan', status: 'LAPSED' } }) };
    page();
    await loaded();

    expect(screen.getByText('old-plan · Assinatura vencida')).toBeVisible();
  });

  it.each(['light', 'dark'] as const)(
    'BR-009-17: a deactivated account has its banner, history, "Reativar conta" and "Encerrar e apagar conta" (%s)',
    async (scheme) => {
      bff.routes[RECORD] = { body: record({ status: 'deactivated', history: HISTORY }) };
      const { baseElement } = page(scheme);
      await loaded();

      expect(screen.getByText('Conta desativada')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Reativar conta' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Encerrar e apagar conta' })).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Desativar conta' })).not.toBeInTheDocument();
      const history = screen.getByRole('region', {
        name: 'Histórico da conta',
      });
      const [first, second] = within(history).getAllByRole('listitem');
      expect(first).toHaveTextContent('Desativada');
      expect(first).toHaveTextContent('por Admin Ficticio');
      expect(first).toHaveTextContent('10/11/2026 14:05');
      // BR-009-11: the reason is text
      expect(first).toHaveTextContent('Motivo: Pedido do titular <b>urgente</b>.');
      expect(second).toHaveTextContent('por administrador não identificado');
      expect(second).not.toHaveTextContent('Observação');
      expect(history.querySelector('li b')).toBeNull();
      await screen.findByText('Profissional · Assinatura ativa');
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('gives each history entry the tone of the status it led to', async () => {
    bff.routes[RECORD] = { body: record({ history: HISTORY }) };
    page();
    await loaded();

    expect(screen.getByText('Desativada', { selector: 'li [data-status]' })).toHaveAttribute(
      'data-status',
      'late',
    );
    expect(screen.getByText('Reativada', { selector: 'li [data-status]' })).toHaveAttribute(
      'data-status',
      'onTime',
    );
  });

  it('shows the note of a reactivation', async () => {
    bff.routes[RECORD] = {
      body: record({ history: [{ ...HISTORY[1], adminName: 'Outro', reason: 'Confirmado.' }] }),
    };
    page();
    await loaded();

    expect(screen.getByText('Observação:').parentElement).toHaveTextContent(
      'Observação: Confirmado.',
    );
  });

  it.each(['light', 'dark'] as const)(
    'BR-010-15: a text removed with the deleted account says so, unlike a reactivation with no note (%s)',
    async (scheme) => {
      bff.routes[RECORD] = {
        body: record({
          name: null,
          email: null,
          phone: null,
          status: 'closed',
          plan: null,
          history: [
            { ...HISTORY[1], at: '2026-11-12T12:00:00.000Z' },
            { ...HISTORY[0], reason: null },
            { ...HISTORY[1], reason: null },
          ],
        }),
      };
      const { baseElement } = page(scheme);

      const history = await screen.findByRole('region', {
        name: 'Histórico da conta',
      });
      const [emptyNote, removedReason, removedNote] = within(history).getAllByRole('listitem');
      expect(removedReason).toHaveTextContent('Motivo removido quando a conta foi excluída.');
      expect(removedReason).toHaveTextContent('por Admin Ficticio');
      expect(removedReason).toHaveTextContent('10/11/2026 14:05');
      expect(removedNote).toHaveTextContent('Observação removida quando a conta foi excluída.');
      expect(emptyNote).toHaveTextContent('Reativada');
      expect(emptyNote).not.toHaveTextContent(/removid|Observação/);
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('BR-009-22: a closure by an admin is read, labelled "Encerrada" with who, when and the text of the request, and is never taken for a reactivation', async () => {
    bff.routes[RECORD] = {
      body: record({
        status: 'closed',
        history: [
          {
            action: 'closed',
            adminId: 'a',
            adminName: 'Admin Ficticio',
            reason: 'Pedido por e-mail do endereço cadastrado',
            at: '2026-12-22T18:40:00.000Z',
          },
          HISTORY[0],
        ],
      }),
    };
    page();
    await loaded();

    const history = await screen.findByRole('region', {
      name: 'Histórico da conta',
    });
    const [closure] = within(history).getAllByRole('listitem');
    expect(closure).toHaveTextContent('Encerrada');
    expect(closure).not.toHaveTextContent('Reativada');
    expect(closure).toHaveTextContent('por Admin Ficticio');
    expect(closure).toHaveTextContent('22/12/2026 15:40');
    expect(closure).toHaveTextContent('Motivo: Pedido por e-mail do endereço cadastrado');
  });

  it('a closed account has no action, only the reason why', async () => {
    bff.routes[RECORD] = { body: record({ status: 'closed' }) };
    page();
    await loaded();

    expect(screen.getByText('Conta encerrada pelo titular')).toBeVisible();
    expect(
      screen.getByText('Conta encerrada: não há o que desativar nem reativar aqui.'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /desativar|reativar/i })).not.toBeInTheDocument();
  });

  it('a purged account shows no personal data', async () => {
    bff.routes[RECORD] = {
      body: record({ name: null, email: null, phone: null, status: 'closed', plan: null }),
    };
    page();

    expect(await screen.findByRole('heading', { level: 1, name: 'Não informado' })).toBeVisible();
    expect(fact('E-mail')).toBe('Não informado');
  });

  it('BR-009-19: the admin cannot deactivate their own account, and the reason is written', async () => {
    env.auth = { user: { _id: ID } };
    page();
    await loaded();

    const button = screen.getByRole('button', { name: 'Desativar conta' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(
      'Você não pode desativar a conta com a qual está conectado.',
    );
    expect(screen.getByText('joana.ficticia@example.test · esta é a sua conta')).toBeVisible();
  });
});

describe('the states of the record page', () => {
  it('shows skeletons while it loads, under a heading', () => {
    bff.routes[RECORD] = () => new Promise(() => undefined);
    page();

    expect(screen.getByRole('heading', { level: 1, name: 'Conta' })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Carregando a conta');
  });

  it('says an unknown account is not found, with the way back', async () => {
    bff.routes[RECORD] = refusal('NOT_FOUND', 404);
    page();

    expect(await screen.findByText('Conta não encontrada')).toBeVisible();
    expect(screen.getAllByRole('link', { name: 'Voltar para a busca' })).toHaveLength(2);
  });

  it('shows a failed load with a retry', async () => {
    bff.routes[RECORD] = refusal('INTERNAL_ERROR', 500);
    const user = userEvent.setup();
    page();
    expect(await screen.findByText('Não conseguimos carregar a conta')).toBeVisible();

    bff.routes[RECORD] = { body: record() };
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await loaded()).toBeVisible();
  });

  it('treats an answer of another shape as a failed load', async () => {
    bff.routes[RECORD] = { body: { id: ID } };
    page();

    expect(await screen.findByText('Não conseguimos carregar a conta')).toBeVisible();
  });
});

async function openDialog(name: 'Desativar conta' | 'Reativar conta') {
  const user = userEvent.setup();
  page();
  await loaded();
  await user.click(screen.getByRole('button', { name }));
  return { user, dialog: screen.getByRole('alertdialog') };
}

describe('BR-009-15: deactivating (DS-27)', () => {
  it.each(['light', 'dark'] as const)(
    'names the account, says what changes and asks the reason (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      page(scheme);
      await loaded();
      await user.click(screen.getByRole('button', { name: 'Desativar conta' }));
      const dialog = screen.getByRole('alertdialog', {
        name: 'Desativar a conta de Joana Ficticia?',
      });

      expect(dialog).toHaveTextContent('joana.ficticia@example.test');
      expect(dialog).toHaveTextContent('A assinatura não é cancelada.');
      const reason = within(dialog).getByRole('textbox', { name: 'Motivo (obrigatório)' });
      // BR-010-15: no warning that the reason outlives the account: the purge removes it
      // the help and then the counter, nothing between them; SC-15: no one else's data
      expect(reason).toHaveAccessibleDescription(
        /^De 3 a 500 caracteres\. Fica no histórico da conta\. Não escreva dados de outras pessoas\.\s*0 de 500$/,
      );
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
      expect(await axe(dialog)).toHaveNoViolations();
    },
  );

  it.each(['', 'ab', '  ab  ', 'a'.repeat(501)])(
    'sends nothing for the reason %j',
    async (text) => {
      const { user, dialog } = await openDialog('Desativar conta');
      if (text) {
        await user.click(within(dialog).getByRole('textbox'));
        await user.paste(text);
      }

      await user.click(within(dialog).getByRole('button', { name: 'Desativar conta' }));

      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'Informe o motivo, de 3 a 500 caracteres.',
      );
      expect(posts()).toEqual([]);
    },
  );

  it('sends the reason as one line, stays busy, then confirms and reads the record again', async () => {
    let finish!: () => void;
    bff.routes[DEACTIVATE] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ body: { id: ID, status: 'deactivated' } });
      });
    const { user, dialog } = await openDialog('Desativar conta');
    await user.type(within(dialog).getByRole('textbox'), 'Suspeita de{Enter}acesso indevido ');

    await user.click(within(dialog).getByRole('button', { name: 'Desativar conta' }));

    expect(within(dialog).getByRole('button', { name: 'Desativando…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(within(dialog).getByRole('textbox')).toBeDisabled();
    expect(posts()[0]?.body).toEqual({ reason: 'Suspeita de acesso indevido' });
    bff.routes[RECORD] = { body: record({ status: 'deactivated' }) };
    await act(async () => finish());

    expect(await screen.findByText('Conta desativada. O histórico foi atualizado.')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Reativar conta' })).toBeVisible();
  });

  it.each([
    ['a server fault', refusal('INTERNAL_ERROR', 500), 'Nada foi alterado. Tente de novo.'],
    [
      'a state conflict',
      refusal('ACCOUNT_STATE_CONFLICT', 409),
      messages.errors.ACCOUNT_STATE_CONFLICT,
    ],
    [
      'the own account',
      refusal('CANNOT_DEACTIVATE_OWN_ACCOUNT', 403),
      messages.errors.CANNOT_DEACTIVATE_OWN_ACCOUNT,
    ],
  ])('shows %s inside the dialog and reads the record again', async (_label, answer, text) => {
    bff.routes[DEACTIVATE] = answer;
    const { user, dialog } = await openDialog('Desativar conta');
    await user.type(within(dialog).getByRole('textbox'), 'Pedido do titular.');

    await user.click(within(dialog).getByRole('button', { name: 'Desativar conta' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Não foi possível desativar a conta');
    expect(alert).toHaveTextContent(text);
    expect(bff.calls.filter((call) => `${call.method} ${call.path}` === RECORD)).toHaveLength(2);
  });

  it('closes without sending on "Cancelar"', async () => {
    const { user, dialog } = await openDialog('Desativar conta');

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    expect(posts()).toEqual([]);
  });
});

describe('BR-009-17: reactivating', () => {
  it('SC-15: the note’s help asks for no one else’s data', async () => {
    const { dialog } = await openDialog('Reativar conta');

    expect(within(dialog).getByRole('textbox')).toHaveAccessibleDescription(
      /^Até 500 caracteres\. Fica no histórico da conta\. Não escreva dados de outras pessoas\.\s*0 de 500$/,
    );
  });

  beforeEach(() => {
    bff.routes[RECORD] = { body: record({ status: 'deactivated' }) };
  });

  it.each([
    ['with no note', '', {}],
    ['with a note', 'Confirmado.', { note: 'Confirmado.' }],
  ])('confirms %s', async (_label, note, body) => {
    const { user, dialog } = await openDialog('Reativar conta');
    expect(dialog).toHaveAccessibleName('Reativar a conta de Joana Ficticia?');
    expect(dialog).toHaveTextContent('Lembretes que venceram durante a desativação');
    expect(await axe(dialog)).toHaveNoViolations();
    if (note) await user.type(within(dialog).getByRole('textbox'), note);

    await user.click(within(dialog).getByRole('button', { name: 'Reativar conta' }));

    expect(posts()[0]?.body).toEqual(body);
    expect(await screen.findByText('Conta reativada. O histórico foi atualizado.')).toBeVisible();
  });

  it('refuses a note over 500 characters', async () => {
    const { user, dialog } = await openDialog('Reativar conta');
    await user.click(within(dialog).getByRole('textbox'));
    await user.paste('a'.repeat(501));

    await user.click(within(dialog).getByRole('button', { name: 'Reativar conta' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'A observação pode ter no máximo 500 caracteres.',
    );
    expect(posts()).toEqual([]);
  });
});
