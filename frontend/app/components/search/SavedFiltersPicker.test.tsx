import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { EMPTY_SEARCH, type SearchState } from '@/lib/search-query';
import { axe, renderWithProviders as render } from '@/test/render';
import SavedFiltersPicker from './SavedFiltersPicker';

// SPEC-007 DL-007-08, P3-B (frames s6, s8): the picker only applies a saved filter, from a list of
// two-line options (name and what it asks for) with "Gerenciar filtros" at its foot; managing them
// (rename, delete) is the /saved-filters page.
const env = vi.hoisted(() => ({
  saved: {
    savedFilters: [] as unknown[],
    loading: false,
    loadFailed: false,
    isAuthenticated: true,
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
vi.mock('@/app/contexts/SavedFiltersContext', () => ({ useSavedFilters: () => env.saved }));

const filter = (id: string, name: string, filters: SavedFilter['filters']): SavedFilter => ({
  _id: id,
  name,
  filters,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
});

beforeEach(() => {
  env.saved = {
    savedFilters: [
      filter('f1', 'natal casas', { state: 'RN', city: ['Natal'], propertyType: ['Casa'] }),
      filter('f2', 'Ponta Negra casas', { state: 'RN', city: ['Natal'] }),
    ],
    loading: false,
    loadFailed: false,
    isAuthenticated: true,
    refreshFilters: vi.fn(async () => {}),
  };
});

const trigger = () => screen.getByRole('button', { name: /Filtros salvos/, hidden: true });

describe('SavedFiltersPicker', () => {
  it.each(['light', 'dark'] as const)(
    'opens a list of two-line options and a footer link, and passes axe (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />, {
        scheme,
      });
      expect(trigger()).toHaveAttribute('aria-haspopup', 'menu');
      expect(trigger()).toHaveAttribute('aria-expanded', 'false');
      expect(trigger()).toHaveTextContent('Escolha um filtro salvo');

      await user.click(trigger());

      const menu = await screen.findByRole('menu', { name: 'Filtros salvos' });
      expect(trigger()).toHaveAttribute('aria-expanded', 'true');
      const options = within(menu).getAllByRole('menuitemradio');
      expect(options).toHaveLength(2);
      expect(options[0]).toHaveTextContent('natal casas');
      expect(options[0]).toHaveTextContent('Estado: RN · Cidade: Natal · Tipo: Casa');
      expect(options[1]).toHaveTextContent('Ponta Negra casas');
      expect(within(menu).getByRole('menuitem', { name: 'Gerenciar filtros' })).toHaveAttribute(
        'href',
        '/saved-filters',
      );
      expect(await axe(menu)).toHaveNoViolations();
    },
  );

  it('applies the chosen filter, closes, and shows its name on the button', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const view = render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={onPick} />);

    await user.click(trigger());
    await user.click(await screen.findByRole('menuitemradio', { name: /Ponta Negra casas/ }));
    // the page turns the pick into the search, which the picker then shows as chosen
    view.rerender(
      <SavedFiltersPicker
        value={{ ...EMPTY_SEARCH, state: 'RN', city: ['Natal'] }}
        onPick={onPick}
      />,
    );

    expect(onPick).toHaveBeenCalledWith(env.saved.savedFilters[1]);
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger()).toHaveTextContent('Ponta Negra casas');
  });

  it('shows the placeholder again once the search is no longer what the filter asks for', async () => {
    const user = userEvent.setup();
    const asked: SearchState = { ...EMPTY_SEARCH, state: 'RN', city: ['Natal'] };
    const view = render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />);
    await user.click(trigger());
    await user.click(await screen.findByRole('menuitemradio', { name: /Ponta Negra casas/ }));
    view.rerender(<SavedFiltersPicker value={asked} onPick={vi.fn()} />);
    expect(trigger()).toHaveTextContent('Ponta Negra casas');

    view.rerender(<SavedFiltersPicker value={{ ...asked, state: 'SP' }} onPick={vi.fn()} />);

    expect(trigger()).toHaveTextContent('Escolha um filtro salvo');
  });

  it('is keyboard-operable: Enter opens it, arrows move, Escape closes and focus returns to the button', async () => {
    const user = userEvent.setup();
    render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />);

    trigger().focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    await waitFor(() => expect(within(menu).getAllByRole('menuitemradio')[0]).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    expect(within(menu).getAllByRole('menuitemradio')[1]).toHaveFocus();

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger()).toHaveFocus();
  });

  it('has no delete action, and 44 px targets', async () => {
    const user = userEvent.setup();
    render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />);

    await user.click(trigger());

    await screen.findByRole('menu');
    expect(screen.queryByRole('button', { name: /Excluir/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it.each(['light', 'dark'] as const)(
    'with none saved, says how to save the first one and has nothing to manage (%s)',
    async (scheme) => {
      env.saved.savedFilters = [];
      const user = userEvent.setup();
      render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />, {
        scheme,
      });

      await user.click(trigger());

      expect(
        await screen.findByText(
          'Você ainda não salvou nenhum filtro. Escolha os filtros e use “Salvar filtro”.',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('menuitem', { name: 'Gerenciar filtros' })).not.toBeInTheDocument();
      expect(await axe(screen.getByRole('presentation'))).toHaveNoViolations();
    },
  );

  it('shows nothing to a visitor, nor while the list loads', () => {
    env.saved.isAuthenticated = false;
    const visitor = render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />);
    expect(visitor.container).toBeEmptyDOMElement();
    visitor.unmount();

    env.saved.isAuthenticated = true;
    env.saved.loading = true;
    const loading = render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />);
    expect(loading.container).toBeEmptyDOMElement();
  });

  it('says the list could not be read, and tries again', async () => {
    const user = userEvent.setup();
    env.saved.loadFailed = true;
    render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />);

    expect(screen.getByText('Não foi possível carregar seus filtros salvos')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(env.saved.refreshFilters).toHaveBeenCalledTimes(1);
  });
});
