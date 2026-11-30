import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBff, refusal, requestRow } from '@/app/components/support/support-test-support';
import messages from '@/messages/pt-BR.json';
import { axe, renderWithProviders as render } from '@/test/render';
import SupportRequestPage from './SupportRequestPage';

// SPEC-009 BR-009-08, BR-009-11, BR-009-12 (frames of one request on /admin/support, #9).
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const ID = '64b7f0000000000000000a01';
const DETAIL = `GET /api/admin/support-requests/${ID}`;
const GRANT = `POST /api/admin/support-requests/${ID}/grant`;
const CLOSE = `POST /api/admin/support-requests/${ID}/close`;
const MARKUP = 'Olá, a cobrança saiu em duplicidade.\n<b>teste</b><script>';

const detail = (over: Record<string, unknown> = {}) => ({
  ...requestRow(),
  subject: 'Cobrança em duplicidade',
  message: MARKUP,
  requester: { name: 'Maria Ficticia', email: 'maria.ficticia@example.test' },
  closedByName: null,
  grant: null,
  otherGrant: null,
  ...over,
});

const GRANT_ANSWER = {
  id: 'g1',
  supportRequestId: ID,
  openedAt: '2026-11-23T17:05:00.000Z',
  expiresAt: '2026-11-30T17:05:00.000Z',
};

let bff: ReturnType<typeof fakeBff>;

beforeEach(() => {
  bff = fakeBff({
    [DETAIL]: { body: detail() },
    [GRANT]: { body: GRANT_ANSWER },
    [CLOSE]: { body: detail({ status: 'closed' }) },
  });
});

afterEach(() => vi.unstubAllGlobals());

const page = (scheme: 'light' | 'dark' = 'light') =>
  render(
    <main>
      <SupportRequestPage id={ID} />
    </main>,
    { scheme },
  );

const loaded = () => screen.findByRole('heading', { level: 1, name: 'FL-2026-000123' });
const access = () => screen.getByRole('region', { name: 'Acesso aos dados' });
const openButton = () => screen.getByRole('button', { name: 'Abrir acesso aos dados' });
const posts = () => bff.calls.filter((call) => call.method === 'POST');

describe('one request', () => {
  it.each(['light', 'dark'] as const)(
    'BR-009-10, BR-009-11: shows the message exactly as written, and who sent it (%s)',
    async (scheme) => {
      const { container, baseElement } = page(scheme);
      await loaded();

      const message = screen.getByRole('region', { name: 'Mensagem' });
      expect(message.textContent).toContain(MARKUP);
      expect(container.querySelector('b, script')).toBeNull();
      const requester = screen.getByRole('region', { name: 'Solicitante' });
      expect(requester).toHaveTextContent('Maria Ficticia');
      expect(requester).toHaveTextContent('maria.ficticia@example.test');
      expect(screen.getByText(/Aberta em/)).toHaveTextContent(
        'Aberta em 23/11/2026 09:41 (horário de Brasília)',
      );
      expect(screen.getByRole('link', { name: 'Voltar para a lista' })).toHaveAttribute(
        'href',
        '/admin/support',
      );
      // BR-009-08: permitted and nobody holds access: it can be opened, with its limits stated
      expect(openButton()).toBeEnabled();
      expect(access()).toHaveTextContent('Somente leitura: nada pode ser alterado.');
      expect(access()).toHaveTextContent('Vale por 7 dias, no máximo');
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it.each([
    [
      'the requester did not permit it',
      { dataAccess: 'not_given' },
      'O solicitante não marcou a permissão',
      'A pessoa não permitiu o acesso aos dados.',
    ],
    [
      'the requester withdrew it',
      { dataAccess: 'withdrawn', dataAccessWithdrawnAt: '2026-11-24T12:50:00.000Z' },
      'O solicitante retirou a permissão em 24/11/2026 09:50.',
      'A pessoa retirou a permissão.',
    ],
    [
      'this admin holds it',
      { grant: GRANT_ANSWER },
      'Válido até 30/11/2026 14:05 (7 dias).',
      'O acesso já está aberto.',
    ],
    [
      'another admin holds it',
      {
        otherGrant: {
          adminName: 'Outro Admin Ficticio',
          openedAt: '2026-11-23T13:20:00.000Z',
          expiresAt: '2026-11-30T13:20:00.000Z',
        },
      },
      'Aberto em 23/11/2026 10:20, válido até 30/11/2026 10:20.',
      'Outro administrador já abriu um acesso.',
    ],
  ])('BR-009-12: cannot open access when %s, and says why', async (_label, over, note, reason) => {
    bff.routes[DETAIL] = { body: detail(over) };
    const { baseElement } = page();
    await loaded();

    expect(access()).toHaveTextContent(note);
    expect(openButton()).toBeDisabled();
    expect(openButton()).toHaveAccessibleDescription(reason);
    expect(await axe(baseElement)).toHaveNoViolations();
  });

  it('names the other holder, or says "outro administrador" without a name', async () => {
    bff.routes[DETAIL] = {
      body: detail({
        otherGrant: {
          adminName: null,
          openedAt: '2026-11-23T13:20:00.000Z',
          expiresAt: '2026-11-30T13:20:00.000Z',
        },
      }),
    };
    page();
    await loaded();

    expect(screen.getByText('Acesso aberto por outro administrador')).toBeVisible();
  });

  it.each([
    ['Admin Ficticio', 'Encerrada por Admin Ficticio em 25/11/2026 11:00.'],
    [null, 'Encerrada em 25/11/2026 11:00.'],
  ])(
    'BR-009-12: a closed request (by %s) has no action and does not reopen',
    async (name, text) => {
      bff.routes[DETAIL] = {
        body: detail({
          status: 'closed',
          closedAt: '2026-11-25T14:00:00.000Z',
          closedByName: name,
        }),
      };
      page();
      await loaded();

      expect(access()).toHaveTextContent(text);
      expect(openButton()).toBeDisabled();
      expect(openButton()).toHaveAccessibleDescription('A solicitação está encerrada.');
      expect(
        screen.queryByRole('button', { name: 'Encerrar solicitação' }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText('Esta solicitação já foi encerrada e não pode ser reaberta.'),
      ).toBeVisible();
    },
  );

  it('says an unknown request is not found, with the way back', async () => {
    bff.routes[DETAIL] = refusal('NOT_FOUND', 404);
    page();

    expect(await screen.findByText('Solicitação não encontrada')).toBeVisible();
    expect(screen.getByRole('heading', { level: 1, name: 'Solicitação' })).toBeVisible();
    expect(screen.getAllByRole('link', { name: 'Voltar para a lista' })).toHaveLength(2);
  });

  it('shows a loading state, then a failed load with a retry', async () => {
    bff.routes[DETAIL] = refusal('INTERNAL_ERROR', 500);
    const user = userEvent.setup();
    page();
    expect(screen.getByRole('status')).toHaveTextContent('Carregando a solicitação');
    expect(await screen.findByText('Não conseguimos carregar a solicitação')).toBeVisible();

    bff.routes[DETAIL] = { body: detail() };
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await loaded()).toBeVisible();
  });
});

async function openDialog(button: () => HTMLElement) {
  const user = userEvent.setup();
  page();
  await loaded();
  await user.click(button());
  return { user, dialog: screen.getByRole('alertdialog') };
}

describe('BR-009-08, BR-002-24: opening access', () => {
  it.each(['light', 'dark'] as const)(
    'repeats the conditions before opening (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      page(scheme);
      await loaded();
      await user.click(openButton());
      const dialog = screen.getByRole('alertdialog', {
        name: 'Abrir acesso aos dados de Maria Ficticia?',
      });

      expect(dialog).toHaveTextContent('Cobrança em duplicidade · Maria Ficticia');
      expect(dialog).toHaveTextContent('Cada leitura fica registrada com o seu nome e o horário.');
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
      expect(await axe(dialog)).toHaveNoViolations();
      await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
      expect(posts()).toEqual([]);
    },
  );

  it('is busy while it opens, then confirms until when and reads the request again', async () => {
    let finish!: () => void;
    bff.routes[GRANT] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ body: GRANT_ANSWER });
      });
    const { user, dialog } = await openDialog(openButton);

    await user.click(within(dialog).getByRole('button', { name: 'Abrir acesso' }));
    expect(within(dialog).getByRole('button', { name: 'Abrindo…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    bff.routes[DETAIL] = { body: detail({ grant: GRANT_ANSWER }) };
    await act(async () => finish());

    expect(await screen.findByText('Acesso aberto até 30/11/2026 14:05.')).toBeVisible();
    expect(await screen.findByText('Acesso aberto por você')).toBeVisible();
  });

  it.each([
    ['a refusal', refusal('NOT_FOUND', 404), 'O acesso não pode ser aberto agora'],
    ['a server fault', refusal('INTERNAL_ERROR', 500), 'Nada foi alterado. Tente de novo.'],
    ['another refusal', refusal('FORBIDDEN', 403), messages.errors.FORBIDDEN],
  ])('shows %s inside the dialog and reads the request again', async (_label, answer, text) => {
    bff.routes[GRANT] = answer;
    const { user, dialog } = await openDialog(openButton);

    await user.click(within(dialog).getByRole('button', { name: 'Abrir acesso' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Não foi possível abrir o acesso');
    expect(alert).toHaveTextContent(text);
    expect(bff.calls.filter((call) => `${call.method} ${call.path}` === DETAIL)).toHaveLength(2);
  });
});

describe('BR-009-12: closing', () => {
  const closeButton = () => screen.getByRole('button', { name: 'Encerrar solicitação' });

  it('explains that access ends at once and it does not reopen, then closes', async () => {
    const { user, dialog } = await openDialog(closeButton);
    expect(dialog).toHaveAccessibleName('Encerrar a solicitação FL-2026-000123?');
    expect(dialog).toHaveTextContent('termina agora, na hora.');
    expect(dialog).toHaveTextContent('Não dá para reabrir.');
    expect(dialog).toHaveTextContent('Nenhum e-mail é enviado por este botão.');
    expect(await axe(dialog)).toHaveNoViolations();
    bff.routes[DETAIL] = {
      body: detail({ status: 'closed', closedAt: '2026-11-25T14:00:00.000Z' }),
    };

    await user.click(within(dialog).getByRole('button', { name: 'Encerrar solicitação' }));

    expect(await screen.findByText('Solicitação encerrada')).toBeVisible();
    expect(posts().map((call) => call.path)).toEqual([`/api/admin/support-requests/${ID}/close`]);
  });

  it('drops the "access open until" notice once the request is closed', async () => {
    const { user, dialog } = await openDialog(openButton);
    bff.routes[DETAIL] = { body: detail({ grant: GRANT_ANSWER }) };
    await user.click(within(dialog).getByRole('button', { name: 'Abrir acesso' }));
    expect(await screen.findByText('Acesso aberto até 30/11/2026 14:05.')).toBeVisible();
    bff.routes[DETAIL] = {
      body: detail({ status: 'closed', closedAt: '2026-11-25T14:00:00.000Z' }),
    };

    await user.click(await screen.findByRole('button', { name: 'Encerrar solicitação' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Encerrar solicitação',
      }),
    );

    expect(await screen.findByText('Solicitação encerrada')).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByText('Acesso aberto até 30/11/2026 14:05.')).not.toBeInTheDocument(),
    );
  });

  it('keeps the dialog when it fails', async () => {
    bff.routes[CLOSE] = refusal('BACKEND_UNAVAILABLE', 502);
    const { user, dialog } = await openDialog(closeButton);

    await user.click(within(dialog).getByRole('button', { name: 'Encerrar solicitação' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Não foi possível encerrar');
    expect(alert).toHaveTextContent('Nada foi alterado. Tente de novo.');
  });
});
