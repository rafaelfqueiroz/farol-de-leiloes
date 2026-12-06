import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { axe, renderWithProviders as render } from '@/test/render';
import SavedFiltersView from './SavedFiltersView';

// SPEC-007 BR-007-11 (frames s9 to s16): the page that lists, renames and deletes saved filters.
const env = vi.hoisted(() => ({
  saved: {
    savedFilters: [] as unknown[],
    loading: false,
    loadFailed: false,
    isAuthenticated: true,
    limit: null as number | null,
    renameFilter: vi.fn(),
    deleteFilter: vi.fn<(id: string) => Promise<boolean>>(),
    refreshFilters: vi.fn(async () => {}),
  },
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/app/contexts/SavedFiltersContext', () => ({
  useSavedFilters: () => env.saved,
}));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const filter = (id: string, name: string, filters: SavedFilter['filters'] = {}): SavedFilter => ({
  _id: id,
  name,
  filters,
  createdAt: '2026-11-18T12:00:00.000Z',
  updatedAt: '2026-11-18T12:00:00.000Z',
});
const FOUR = [
  filter('f1', 'natal casas', { state: 'RN', city: ['Natal'], propertyType: ['Casa'] }),
  filter('f2', 'Ponta Negra casas', { state: 'RN', city: ['Natal'] }),
  filter('f3', 'Parnamirim até R$ 150 mil', { state: 'RN', maxPrice: '150000.00' }),
  filter('f4', 'Apartamentos FGTS', { paymentMethods: ['FGTS'], sort: 'discount_desc' }),
];

beforeEach(() => {
  env.saved = {
    savedFilters: FOUR,
    loading: false,
    loadFailed: false,
    isAuthenticated: true,
    limit: null,
    renameFilter: vi.fn(),
    deleteFilter: vi.fn(async () => true),
    refreshFilters: vi.fn(async () => {}),
  };
});

describe('SavedFiltersView', () => {
  it.each(['light', 'dark'] as const)(
    'lists each filter with its actions under the one h1, and passes axe (%s)',
    async (scheme) => {
      const { container } = render(<SavedFiltersView />, { scheme });

      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 1, name: 'Filtros salvos' })).toBeVisible();
      const rows = within(screen.getByRole('list', { name: 'Seus filtros salvos' })).getAllByRole(
        'listitem',
      );
      expect(rows).toHaveLength(4);
      expect(within(rows[1] as HTMLElement).getByRole('heading', { level: 2 })).toHaveTextContent(
        'Ponta Negra casas',
      );
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('counts the filters, and against the limit only once the API has said it', () => {
    const view = render(<SavedFiltersView />);
    expect(screen.getByText('4 filtros salvos.')).toBeVisible();
    view.unmount();

    env.saved.limit = 10;
    render(<SavedFiltersView />);
    expect(screen.getByText('4 de 10 filtros salvos.')).toBeVisible();
  });

  it('says "1 filtro salvo."', () => {
    env.saved.savedFilters = [FOUR[0]];
    render(<SavedFiltersView />);

    expect(screen.getByText('1 filtro salvo.')).toBeVisible();
  });

  it('renames through the dialog and shows the new name (s10)', async () => {
    const user = userEvent.setup();
    env.saved.renameFilter.mockResolvedValue({ ...FOUR[0], name: 'Natal casas' });
    render(<SavedFiltersView />);

    await user.click(screen.getByRole('button', { name: 'Renomear: natal casas' }));
    const dialog = screen.getByRole('dialog', { name: 'Renomear filtro' });
    expect(within(dialog).getByLabelText('Nome do filtro')).toHaveValue('natal casas');
    await user.clear(within(dialog).getByLabelText('Nome do filtro'));
    await user.type(within(dialog).getByLabelText('Nome do filtro'), 'Natal casas');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nome' }));

    await waitFor(() => expect(env.saved.renameFilter).toHaveBeenCalledWith('f1', 'Natal casas'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Renomear filtro' })).not.toBeInTheDocument(),
    );
  });

  it('asks before deleting, with the safe action first (s12), and says it was deleted (s13)', async () => {
    const user = userEvent.setup();
    render(<SavedFiltersView />);

    await user.click(screen.getByRole('button', { name: 'Excluir: natal casas' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Excluir o filtro “natal casas”?',
    });
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    expect(env.saved.deleteFilter).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Excluir filtro' }));

    await waitFor(() => expect(env.saved.deleteFilter).toHaveBeenCalledWith('f1'));
    expect(await screen.findByText('Filtro “natal casas” excluído.')).toBeVisible();
  });

  it('keeps the filter and says so inside the dialog when the delete fails', async () => {
    const user = userEvent.setup();
    env.saved.deleteFilter.mockResolvedValue(false);
    render(<SavedFiltersView />);

    await user.click(screen.getByRole('button', { name: 'Excluir: natal casas' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Excluir filtro' }));

    expect(
      await within(dialog).findByText('Não foi possível excluir o filtro. Tente de novo.'),
    ).toBeVisible();
    expect(screen.queryByText('Filtro “natal casas” excluído.')).not.toBeInTheDocument();
  });

  it('cancelling the delete asks nothing', async () => {
    const user = userEvent.setup();
    render(<SavedFiltersView />);

    await user.click(screen.getByRole('button', { name: 'Excluir: natal casas' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }),
    );

    expect(env.saved.deleteFilter).not.toHaveBeenCalled();
  });

  it.each(['light', 'dark'] as const)(
    'with no filter saved, invites to the search, still one h1 (s14, %s)',
    async (scheme) => {
      env.saved.savedFilters = [];
      const { container } = render(<SavedFiltersView />, { scheme });

      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByText('Você ainda não salvou nenhum filtro.')).toBeVisible();
      expect(
        screen.getByRole('heading', { level: 2, name: 'Você ainda não salvou nenhum filtro' }),
      ).toBeVisible();
      expect(screen.getByRole('link', { name: 'Buscar imóveis' })).toHaveAttribute(
        'href',
        '/search',
      );
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('while loading, shows skeleton rows that are announced, still one h1 (s15)', async () => {
    env.saved.loading = true;
    env.saved.savedFilters = [];
    const { container } = render(<SavedFiltersView />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('status', { name: 'Carregando filtros salvos' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('when the list cannot be read, says so and tries again (s16), still one h1', async () => {
    const user = userEvent.setup();
    env.saved.loadFailed = true;
    env.saved.savedFilters = [];
    const { container } = render(<SavedFiltersView />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Não foi possível carregar seus filtros salvos',
    );
    expect(await axe(container)).toHaveNoViolations();
    await act(async () => {
      await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    });
    expect(env.saved.refreshFilters).toHaveBeenCalledTimes(1);
  });

  it('shows nothing for someone who is not signed in', () => {
    env.saved.isAuthenticated = false;
    const { container } = render(<SavedFiltersView />);

    expect(container).toBeEmptyDOMElement();
  });
});
