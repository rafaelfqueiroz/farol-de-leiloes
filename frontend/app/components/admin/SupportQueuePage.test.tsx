import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fakeBff,
  pageOf,
  refusal,
  requestRow,
} from '@/app/components/support/support-test-support';
import { axe, renderWithProviders as render } from '@/test/render';
import SupportQueuePage from './SupportQueuePage';

// SPEC-009 BR-009-12 (frames "lista de solicitações" of /admin/support, approved on #9).
const LIST = (query: string) => `GET /api/admin/support-requests?${query}`;
const OPEN = LIST('status=open&page=1&pageSize=20');
const CLOSED = LIST('status=closed&page=1&pageSize=20');
const ALL = LIST('page=1&pageSize=20');

const row = (over: Record<string, unknown> = {}) => ({
  ...requestRow(over),
  requester: { name: 'Maria Ficticia', email: 'maria.ficticia@example.test' },
  ...over,
});

let bff: ReturnType<typeof fakeBff>;

beforeEach(() => {
  bff = fakeBff({
    [OPEN]: { body: pageOf([row()]) },
    [CLOSED]: { body: pageOf([]) },
    [ALL]: { body: pageOf([]) },
  });
});

afterEach(() => vi.unstubAllGlobals());

const page = (scheme: 'light' | 'dark' = 'light') =>
  render(
    <main>
      <SupportQueuePage />
    </main>,
    { scheme },
  );

const cards = () => screen.findByRole('list', { name: 'Solicitações de suporte' });
const filter = (name: string) => screen.getByRole('button', { name });

describe('the queue', () => {
  it.each(['light', 'dark'] as const)(
    'BR-009-12: shows the open requests first, with who sent each, and passes axe (%s)',
    async (scheme) => {
      const { baseElement } = page(scheme);

      const item = within(await cards()).getByRole('listitem', {
        name: 'Solicitação FL-2026-000123',
      });
      expect(item).toHaveTextContent('Maria Ficticia · maria.ficticia@example.test');
      expect(item).toHaveTextContent('23/11/2026 09:41');
      expect(item).toHaveTextContent('Aberta');
      expect(item).toHaveTextContent('Permitido');
      expect(within(item).getByRole('link', { name: 'FL-2026-000123' })).toHaveAttribute(
        'href',
        '/admin/support/64b7f0000000000000000a01',
      );
      expect(filter('Abertas')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('Horário de Brasília.')).toBeVisible();
      expect(bff.calls.map((call) => `${call.method} ${call.path}`)).toEqual([OPEN]);
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('BR-009-11: shows a subject and a name with markup as text', async () => {
    bff.routes[OPEN] = {
      body: pageOf([
        row({ subject: '<script>x</script>', requester: { name: '<b>n</b>', email: null } }),
      ]),
    };
    const { container } = page();

    const list = await cards();
    expect(list).toHaveTextContent('<script>x</script>');
    expect(list).toHaveTextContent('<b>n</b>');
    expect(container.querySelector('script, b')).toBeNull();
  });

  it('filters by status, and offers every one from an empty filter', async () => {
    const user = userEvent.setup();
    page();
    await cards();

    await user.click(filter('Encerradas'));
    expect(
      await screen.findByRole('heading', { name: 'Nenhuma solicitação encerrada' }),
    ).toBeVisible();
    // a second press of the chosen segment keeps it chosen
    await user.click(filter('Encerradas'));
    expect(filter('Encerradas')).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Ver todas' }));
    expect(await screen.findByRole('heading', { name: 'Nenhuma solicitação' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Ver todas' })).not.toBeInTheDocument();
  });

  it('says when nothing is open (frame "Lista vazia")', async () => {
    bff.routes[OPEN] = { body: pageOf([]) };
    page();

    expect(
      await screen.findByRole('heading', { name: 'Nenhuma solicitação aberta' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ver todas' })).toBeVisible();
  });

  it('shows a loading state', () => {
    bff.routes[OPEN] = () => new Promise(() => undefined);
    page();

    expect(screen.getByRole('status')).toHaveTextContent('Carregando solicitações');
  });

  it('shows a failed load and reads again', async () => {
    bff.routes[OPEN] = refusal('INTERNAL_ERROR', 500);
    const user = userEvent.setup();
    page();
    expect(await screen.findByText('Não conseguimos carregar as solicitações')).toBeVisible();

    bff.routes[OPEN] = { body: pageOf([row()]) };
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await cards()).toBeVisible();
  });

  it('AR-35: pages a long queue', async () => {
    const many = Array.from({ length: 20 }, (_, i) => row({ id: `${i}`, protocol: `P-${i}` }));
    bff.routes[OPEN] = { body: pageOf(many, 21) };
    bff.routes[LIST('status=open&page=2&pageSize=20')] = {
      body: pageOf([row({ protocol: 'P-last' })], 21, 2),
    };
    const user = userEvent.setup();
    page();
    expect(await screen.findByText('1 a 20 de 21 solicitações')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Próxima página' }));

    expect(await screen.findByText('21 a 21 de 21 solicitações')).toBeVisible();
  });
});
