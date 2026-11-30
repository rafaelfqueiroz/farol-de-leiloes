import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/pt-BR.json';
import { axe, renderWithProviders as render } from '@/test/render';
import MyRequests from './MyRequests';
import { fakeBff, pageOf, refusal, requestRow, SUPPORT_ADDRESS } from './support-test-support';

// SPEC-009 BR-009-09, BR-009-08 (frames "Minhas solicitações", approved on #9).
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const LIST = 'GET /api/support/mine?page=1&pageSize=20';
const FIRST = requestRow();
const WITHDRAW = `POST /api/support/mine/${FIRST.id}/withdraw-data-access`;

const ROWS = [
  FIRST,
  requestRow({ id: '2', protocol: 'FL-2026-000121', dataAccess: 'withdrawn' }),
  requestRow({ id: '3', protocol: 'FL-2026-000118', dataAccess: 'not_given' }),
  requestRow({ id: '4', protocol: 'FL-2026-000102', status: 'closed' }),
];

let bff: ReturnType<typeof fakeBff>;

beforeEach(() => {
  bff = fakeBff({ [LIST]: { body: pageOf(ROWS) } });
});

afterEach(() => vi.unstubAllGlobals());

const section = (scheme: 'light' | 'dark' = 'light') =>
  render(
    <main>
      <MyRequests supportEmail={SUPPORT_ADDRESS} />
    </main>,
    { scheme },
  );

const cards = () => screen.findByRole('list', { name: 'Minhas solicitações' });
const card = async (protocol: string) =>
  within(await cards()).getByRole('listitem', { name: `Solicitação ${protocol}` });

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    within(await card('FL-2026-000123')).getByRole('button', {
      name: 'Retirar permissão da solicitação FL-2026-000123',
    }),
  );
  return screen.getByRole('alertdialog', {
    name: 'Retirar a permissão de acesso aos seus dados?',
  });
}

describe('BR-009-09: the list', () => {
  it.each(['light', 'dark'] as const)(
    'gives protocol, subject, date, status and permission of each, and passes axe (%s)',
    async (scheme) => {
      const { baseElement } = section(scheme);

      const first = await card('FL-2026-000123');
      expect(first).toHaveTextContent('Dúvida sobre a cobrança do plano');
      expect(first).toHaveTextContent('23/11/2026 09:41');
      expect(first).toHaveTextContent('Aberta');
      expect(first).toHaveTextContent('Permitido');
      expect(await card('FL-2026-000121')).toHaveTextContent('Retirado');
      expect(await card('FL-2026-000118')).toHaveTextContent('Não permitido');
      // a closed request keeps its last permission value
      expect(await card('FL-2026-000102')).toHaveTextContent(/Encerrada.*Permitido/);
      expect(screen.getByText('Só você vê esta lista. Horário de Brasília.')).toBeVisible();
      const table = screen.getByRole('table', { name: 'Minhas solicitações', hidden: true });
      expect(within(table).getAllByRole('row', { hidden: true })).toHaveLength(5);
      expect(
        screen.queryByRole('navigation', { name: 'Navegação por páginas' }),
      ).not.toBeInTheDocument();
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('BR-009-08: offers to withdraw only a permission in force on an open request', async () => {
    section();
    const list = await cards();

    expect(within(list).getAllByRole('button')).toHaveLength(1);
  });

  it('BR-009-11: shows a subject with markup as text', async () => {
    bff.routes[LIST] = { body: pageOf([requestRow({ subject: '<img src=x onerror=alert(1)>' })]) };
    const { container } = section();

    expect(await card('FL-2026-000123')).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(container.querySelector('img')).toBeNull();
  });

  it('AR-35: pages a long list at the product’s page size', async () => {
    bff.routes[LIST] = {
      body: pageOf(
        Array.from({ length: 20 }, (_, i) =>
          requestRow({ id: `${i}`, protocol: `FL-2026-0001${i}` }),
        ),
        23,
      ),
    };
    bff.routes['GET /api/support/mine?page=2&pageSize=20'] = {
      body: pageOf([requestRow({ id: 'z', protocol: 'FL-2026-000001' })], 23, 2),
    };
    const user = userEvent.setup();
    section();
    expect(await screen.findByText('1 a 20 de 23 solicitações')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Próxima página' }));

    expect(await screen.findByText('21 a 21 de 23 solicitações')).toBeVisible();
    expect(screen.getByText('Página 2 de 2')).toBeVisible();
  });

  it('offers the form from an empty list (frame "Vazio")', async () => {
    bff.routes[LIST] = { body: pageOf([]) };
    const { baseElement } = section();

    expect(
      await screen.findByRole('heading', { name: 'Você ainda não abriu nenhuma solicitação' }),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Abrir uma solicitação' })).toHaveAttribute(
      'href',
      '#fm-h',
    );
    expect(await axe(baseElement)).toHaveNoViolations();
  });

  it('shows a loading state (frame "Carregando")', () => {
    bff.routes[LIST] = () => new Promise(() => undefined);
    section();

    expect(screen.getByRole('status')).toHaveTextContent('Carregando suas solicitações');
  });

  it.each([
    ['a refusal', refusal('INTERNAL_ERROR', 500)],
    ['an answer of another shape', { body: { items: 'x' } }],
  ])('shows %s as a failed load, and reads again', async (_label, answer) => {
    bff.routes[LIST] = answer;
    const user = userEvent.setup();
    section();
    expect(await screen.findByText('Não conseguimos carregar suas solicitações')).toBeVisible();

    bff.routes[LIST] = { body: pageOf(ROWS) };
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await card('FL-2026-000123')).toBeVisible();
  });
});

describe('BR-009-08: withdrawing the permission', () => {
  it.each(['light', 'dark'] as const)(
    'confirms first, saying what changes, with the safe action focused (DS-27, %s)',
    async (scheme) => {
      const user = userEvent.setup();
      section(scheme);

      const dialog = await openDialog(user);

      expect(dialog).toHaveAccessibleDescription(/agora, na hora/);
      expect(dialog).toHaveTextContent(
        'Para permitir o acesso de novo, abra uma nova solicitação.',
      );
      expect(dialog).toHaveTextContent('FL-2026-000123');
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
      expect(await axe(dialog)).toHaveNoViolations();
      await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
      expect(bff.calls.some((call) => call.method === 'POST')).toBe(false);
    },
  );

  it('is busy while it withdraws, then shows "Retirado", no button, and a short confirmation', async () => {
    let finish!: () => void;
    bff.routes[WITHDRAW] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ body: requestRow({ dataAccess: 'withdrawn' }) });
      });
    const user = userEvent.setup();
    section();
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole('button', { name: 'Retirar permissão' }));

    expect(within(dialog).getByRole('button', { name: 'Retirando…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDisabled();

    bff.routes[LIST] = { body: pageOf([requestRow({ dataAccess: 'withdrawn' })]) };
    await act(async () => finish());

    expect(
      await screen.findByText('Permissão retirada. A equipe não tem mais acesso aos seus dados.'),
    ).toBeVisible();
    const row = await card('FL-2026-000123');
    expect(row).toHaveTextContent(/Aberta.*Retirado/);
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
  });

  it('keeps the dialog and the list when it fails, with the address', async () => {
    bff.routes[WITHDRAW] = refusal('INTERNAL_ERROR', 500);
    const user = userEvent.setup();
    section();
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole('button', { name: 'Retirar permissão' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Não foi possível retirar a permissão');
    expect(alert).toHaveTextContent(
      `Nada foi alterado. Tente de novo; se continuar, escreva para ${SUPPORT_ADDRESS}.`,
    );
  });

  it('says a request closed meanwhile is closed, and reads the list again', async () => {
    bff.routes[WITHDRAW] = refusal('SUPPORT_REQUEST_CLOSED', 409);
    const user = userEvent.setup();
    section();
    const dialog = await openDialog(user);
    bff.routes[LIST] = { body: pageOf([requestRow({ status: 'closed' })]) };

    await user.click(within(dialog).getByRole('button', { name: 'Retirar permissão' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      messages.errors.SUPPORT_REQUEST_CLOSED,
    );
    expect(bff.calls.filter((call) => call.method === 'GET')).toHaveLength(2);
  });
});
