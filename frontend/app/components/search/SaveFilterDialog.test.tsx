import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api-error';
import { EMPTY_SEARCH } from '@/lib/search-query';
import { axe, renderWithProviders as render } from '@/test/render';
import SaveFilterDialog from './SaveFilterDialog';

// SPEC-005 BR-007-10: "Salvar filtro" says "saved" only when a filter was saved.
const env = vi.hoisted(() => ({
  saved: {
    isAuthenticated: true,
    saveFilter: vi.fn(),
    savedFilters: [] as unknown[],
    limit: null as number | null,
  },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/search',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/app/contexts/SavedFiltersContext', () => ({ useSavedFilters: () => env.saved }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

beforeEach(() => {
  env.saved.isAuthenticated = true;
  env.saved.saveFilter = vi.fn();
  env.saved.savedFilters = [];
  env.saved.limit = null;
});

function Dialog({ onSaved, onClose }: { onSaved: (name: string) => void; onClose: () => void }) {
  return <SaveFilterDialog open search={EMPTY_SEARCH} onClose={onClose} onSaved={onSaved} />;
}

describe('SaveFilterDialog', () => {
  it('reports a saved filter and closes', async () => {
    const user = userEvent.setup();
    env.saved.saveFilter.mockResolvedValue({ _id: '1', name: 'Natal' });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<Dialog onSaved={onSaved} onClose={onClose} />);

    await user.type(screen.getByLabelText('Nome do filtro'), 'Natal');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    // the toast names the filter (frame s5)
    expect(onSaved).toHaveBeenCalledWith('Natal');
    expect(onClose).toHaveBeenCalled();
  });

  it('when the limit is reached, says so and links to "Gerenciar filtros" (frame s4)', async () => {
    const user = userEvent.setup();
    env.saved.saveFilter.mockRejectedValue(
      new ApiError('SAVED_FILTER_LIMIT_REACHED', { limit: 10 }, 409),
    );
    const onClose = vi.fn();
    render(<Dialog onSaved={vi.fn()} onClose={onClose} />);

    await user.type(screen.getByLabelText('Nome do filtro'), 'Natal');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText(/Você atingiu o limite de 10 filtros salvos/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Gerenciar filtros' })).toHaveAttribute(
      'href',
      '/saved-filters',
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['light', 'dark'] as const)(
    'with the limit known and reached, opens already warning, with the field and "Salvar" off (frame s4, %s)',
    async (scheme) => {
      env.saved.limit = 2;
      env.saved.savedFilters = [{ _id: 'a' }, { _id: 'b' }];
      render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />, { scheme });

      const dialog = screen.getByRole('dialog', { name: 'Salvar filtro' });
      expect(
        within(dialog).getByText(
          'Você chegou ao limite de 2 filtros salvos. Exclua um para salvar outro.',
        ),
      ).toBeVisible();
      expect(within(dialog).getByRole('link', { name: 'Gerenciar filtros' })).toHaveAttribute(
        'href',
        '/saved-filters',
      );
      expect(within(dialog).getByLabelText('Nome do filtro')).toBeDisabled();
      expect(within(dialog).getByRole('button', { name: 'Salvar' })).toBeDisabled();
      expect(await axe(dialog)).toHaveNoViolations();
    },
  );

  it('at the limit, focus starts on "Gerenciar filtros", since the field is off (DS-21)', async () => {
    env.saved.limit = 1;
    env.saved.savedFilters = [{ _id: 'a' }];
    render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Gerenciar filtros' })).toHaveFocus(),
    );
  });

  it('opens ready to save while the account is under the limit, or the limit is not known', () => {
    env.saved.limit = 2;
    env.saved.savedFilters = [{ _id: 'a' }];
    const under = render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByLabelText('Nome do filtro')).toBeEnabled();
    expect(screen.queryByRole('link', { name: 'Gerenciar filtros' })).not.toBeInTheDocument();
    under.unmount();

    env.saved.limit = null;
    env.saved.savedFilters = [{ _id: 'a' }, { _id: 'b' }];
    render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByLabelText('Nome do filtro')).toBeEnabled();
  });

  it('shows no link to manage filters for another refusal', async () => {
    const user = userEvent.setup();
    env.saved.saveFilter.mockRejectedValue(new ApiError('SAVED_FILTER_NAME_TAKEN', {}, 409));
    render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText('Nome do filtro'), 'Natal');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText(/Já existe um filtro com este nome/)).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Gerenciar filtros' })).not.toBeInTheDocument();
  });

  it('does not say "saved" when nothing was saved (no signed-in account): it closes and invites to sign in', async () => {
    const user = userEvent.setup();
    env.saved.saveFilter.mockResolvedValue(null);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<Dialog onSaved={onSaved} onClose={onClose} />);

    await user.type(screen.getByLabelText('Nome do filtro'), 'Natal');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByText(/Filtro salvo/)).not.toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Entrar' })).toBeInTheDocument();
  });

  it('closes when the account signs out while it is open', async () => {
    const onClose = vi.fn();
    const view = render(<Dialog onSaved={vi.fn()} onClose={onClose} />);
    expect(onClose).not.toHaveBeenCalled();

    env.saved.isAuthenticated = false;
    view.rerender(<Dialog onSaved={vi.fn()} onClose={onClose} />);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
