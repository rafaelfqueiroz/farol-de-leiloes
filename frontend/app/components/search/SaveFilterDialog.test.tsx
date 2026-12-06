import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api-error';
import { EMPTY_SEARCH } from '@/lib/search-query';
import { renderWithProviders as render } from '@/test/render';
import SaveFilterDialog from './SaveFilterDialog';

// SPEC-005 BR-007-10: "Salvar filtro" says "saved" only when a filter was saved.
const env = vi.hoisted(() => ({
  saved: {
    isAuthenticated: true,
    saveFilter: vi.fn(),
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
