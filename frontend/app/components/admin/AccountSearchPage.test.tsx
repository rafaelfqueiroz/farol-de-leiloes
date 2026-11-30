import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBff, pageOf, refusal } from '@/app/components/support/support-test-support';
import messages from '@/messages/pt-BR.json';
import { axe, renderWithProviders as render } from '@/test/render';
import AccountSearchPage from './AccountSearchPage';
import { forgetSearch } from './last-search';

// SPEC-009 BR-009-13, BR-009-14 (frames of /admin/accounts, approved on #9).
const env = vi.hoisted(() => ({ auth: { user: { _id: 'admin-1' } } }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));

const SEARCH = (terms: string, page = 1) =>
  `GET /api/admin/accounts?q=${terms}&page=${page}&pageSize=20`;

const row = (over: Record<string, unknown> = {}) => ({
  id: '64b7f0000000000000000a01',
  name: 'Joana Ficticia',
  email: 'joana.ficticia@example.test',
  status: 'active',
  createdAt: '2026-03-05T13:12:00.000Z',
  ...over,
});

const ROWS = [
  row(),
  row({ id: '2', name: 'Joana Souza', status: 'deactivated' }),
  row({ id: '3', name: 'Carlos Ficticio', status: 'closed' }),
];

let bff: ReturnType<typeof fakeBff>;

beforeEach(() => {
  env.auth = { user: { _id: 'admin-1' } };
  forgetSearch();
  bff = fakeBff({ [SEARCH('joana')]: { body: pageOf(ROWS) } });
});

afterEach(() => vi.unstubAllGlobals());

const page = (scheme: 'light' | 'dark' = 'light') =>
  render(
    <main>
      <AccountSearchPage />
    </main>,
    { scheme },
  );

const field = () => screen.getByRole('textbox', { name: 'Buscar por nome ou e-mail' });

async function search(terms: string) {
  const user = userEvent.setup();
  await user.clear(field());
  if (terms) await user.type(field(), terms);
  await user.click(screen.getByRole('button', { name: 'Buscar' }));
  return user;
}

const cards = () => screen.findByRole('list', { name: 'Contas encontradas' });

describe('BR-009-13: before and while searching', () => {
  it.each(['light', 'dark'] as const)(
    'lists nothing until a search, and says each one is logged (%s)',
    async (scheme) => {
      const { baseElement } = page(scheme);

      expect(screen.getByRole('heading', { level: 1, name: 'Contas' })).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Busque uma conta' })).toBeVisible();
      expect(field()).toHaveAccessibleDescription(
        'Digite pelo menos 3 caracteres. Cada busca fica registrada.',
      );
      expect(bff.calls).toEqual([]);
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it.each([
    ['', 'Digite pelo menos 3 caracteres.'],
    ['jo', 'Digite pelo menos 3 caracteres.'],
    ['  jo   ', 'Digite pelo menos 3 caracteres.'],
    ['a'.repeat(101), 'Use no máximo 100 caracteres.'],
  ])('BR-009-13: sends no search for %j', async (terms, message) => {
    page();

    await search(terms);

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(bff.calls).toEqual([]);
  });

  it('shows skeletons and a busy button while it searches', async () => {
    bff.routes[SEARCH('joana')] = () => new Promise(() => undefined);
    page();

    await search('joana');

    expect(screen.getByRole('status')).toHaveTextContent('Buscando contas');
    expect(screen.getByRole('button', { name: 'Buscando…' })).toHaveAttribute('aria-busy', 'true');
  });
});

describe('BR-009-13: the results', () => {
  it.each(['light', 'dark'] as const)(
    'lists name, email, creation and status with a way to each record, and passes axe (%s)',
    async (scheme) => {
      const { baseElement } = page(scheme);

      await search('joana');

      const list = await cards();
      expect(screen.getByRole('heading', { name: 'Resultados para “joana”' })).toBeVisible();
      expect(screen.getByText('3 de 3 contas')).toBeVisible();
      const first = within(list).getByRole('listitem', { name: 'Joana Ficticia' });
      expect(first).toHaveTextContent('joana.ficticia@example.test');
      expect(first).toHaveTextContent('Criada em 05/03/2026');
      expect(first).toHaveTextContent('Ativa');
      expect(
        within(first).getByRole('link', { name: 'Abrir conta de Joana Ficticia' }),
      ).toHaveAttribute('href', '/admin/accounts/64b7f0000000000000000a01');
      expect(within(list).getByRole('listitem', { name: 'Joana Souza' })).toHaveTextContent(
        'Desativada',
      );
      expect(within(list).getByRole('listitem', { name: 'Carlos Ficticio' })).toHaveTextContent(
        'Encerrada',
      );
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('BR-009-14: asks again, a new search, when the same terms are sent again', async () => {
    page();
    await search('joana');
    await cards();

    await search('joana');
    await cards();

    expect(bff.calls).toHaveLength(2);
  });

  it('AR-35: pages the results at the product’s page size', async () => {
    const many = Array.from({ length: 20 }, (_, i) => row({ id: `${i}`, name: `Conta ${i}` }));
    bff.routes[SEARCH('joana')] = { body: pageOf(many, 23) };
    bff.routes[SEARCH('joana', 2)] = { body: pageOf([row()], 23, 2) };
    page();
    const user = await search('joana');
    expect(await screen.findByText('1 a 20 de 23 contas')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Próxima página' }));

    expect(await screen.findByText('21 a 21 de 23 contas')).toBeVisible();
  });

  it('says when nothing matches', async () => {
    bff.routes[SEARCH('zzz.nada')] = { body: pageOf([]) };
    page();

    await search('zzz.nada');

    expect(
      await screen.findByRole('heading', { name: 'Nenhuma conta encontrada para “zzz.nada”' }),
    ).toBeVisible();
  });

  it.each([
    ['a server fault', refusal('INTERNAL_ERROR', 500), 'Tente de novo em instantes.'],
    ['the search limit', refusal('TOO_MANY_REQUESTS', 429), messages.errors.TOO_MANY_REQUESTS],
  ])('shows %s with a retry', async (_label, answer, text) => {
    bff.routes[SEARCH('joana')] = answer;
    page();
    const user = await search('joana');
    expect(await screen.findByText('Não conseguimos buscar as contas')).toBeVisible();
    expect(screen.getByText(text)).toBeVisible();

    bff.routes[SEARCH('joana')] = { body: pageOf(ROWS) };
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await cards()).toBeVisible();
  });

  it('SC-15: keeps the terms in memory for the way back, never in the address, and for that admin only', async () => {
    const first = page();
    await search('joana');
    await cards();
    expect(window.location.href).not.toContain('joana');
    expect(JSON.stringify(window.localStorage)).not.toContain('joana');
    first.unmount();

    const back = page();
    expect(field()).toHaveValue('joana');
    expect(await cards()).toBeVisible();
    back.unmount();

    env.auth = { user: { _id: 'admin-2' } };
    page();
    expect(field()).toHaveValue('');
    expect(screen.getByRole('heading', { name: 'Busque uma conta' })).toBeVisible();
  });
});

describe('SC-33 finding 4: one admin’s search is not shown to another', () => {
  it('drops the results and the terms when the account changes without a reload', async () => {
    const view = () => (
      <main>
        <AccountSearchPage />
      </main>
    );
    const { rerender } = render(view());
    await search('joana');
    await cards();

    env.auth = { user: { _id: 'admin-2' } };
    rerender(view());

    expect(field()).toHaveValue('');
    expect(screen.queryByRole('list', { name: 'Contas encontradas' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Busque uma conta' })).toBeVisible();
  });
});

describe('SC-33 finding 6: a search under way is not sent twice (BR-009-14)', () => {
  it('ignores a second submit, which would be a second logged search', async () => {
    bff.routes[SEARCH('joana')] = () => new Promise(() => undefined);
    page();
    const user = await search('joana');

    await user.click(screen.getByRole('button', { name: 'Buscando…' }));
    await user.type(field(), '{Enter}');

    expect(bff.calls).toHaveLength(1);
  });
});
