import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { EMPTY_SEARCH } from '@/lib/search-query';
import { axe, renderWithProviders as render } from '@/test/render';
import SavedFiltersPicker from './SavedFiltersPicker';

// SPEC-007 DL-007-08, P3-B (frames s6, s8): the picker only applies a saved filter; managing them
// (rename, delete) is the /saved-filters page, one link away.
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

const filter = (id: string, name: string): SavedFilter => ({
  _id: id,
  name,
  filters: { state: 'RN' },
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
});

beforeEach(() => {
  env.saved = {
    savedFilters: [filter('f1', 'natal casas'), filter('f2', 'Ponta Negra casas')],
    loading: false,
    loadFailed: false,
    isAuthenticated: true,
    refreshFilters: vi.fn(async () => {}),
  };
});

describe('SavedFiltersPicker', () => {
  it.each(['light', 'dark'] as const)(
    'lists the filters, offers "Gerenciar filtros", and passes axe (%s)',
    async (scheme) => {
      const { container } = render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />, {
        scheme,
      });

      const select = screen.getByLabelText('Filtros salvos');
      expect(
        within(select)
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['Escolha um filtro', 'natal casas', 'Ponta Negra casas']);
      expect(screen.getByRole('link', { name: 'Gerenciar filtros' })).toHaveAttribute(
        'href',
        '/saved-filters',
      );
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('applies the chosen filter and has no delete action', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={onPick} />);

    await user.selectOptions(screen.getByLabelText('Filtros salvos'), 'f2');

    expect(onPick).toHaveBeenCalledWith(env.saved.savedFilters[1]);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it.each(['light', 'dark'] as const)(
    'with none saved, says how to save the first one and has nothing to manage (%s)',
    async (scheme) => {
      env.saved.savedFilters = [];
      const { container } = render(<SavedFiltersPicker value={EMPTY_SEARCH} onPick={vi.fn()} />, {
        scheme,
      });

      expect(
        screen.getByText(
          'Você ainda não salvou nenhum filtro. Escolha os filtros e use “Salvar filtro”.',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('link', { name: 'Gerenciar filtros' })).not.toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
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
