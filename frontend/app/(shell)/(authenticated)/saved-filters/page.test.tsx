import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/test/render';
import SavedFiltersPage from './page';

vi.mock('@/app/components/SavedFiltersView', () => ({
  default: () => <h1>Filtros salvos</h1>,
}));
vi.mock('@/app/contexts/SavedFiltersContext', () => ({
  SavedFiltersProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="saved-filters-provider">{children}</div>
  ),
}));

describe('saved filters page (/saved-filters)', () => {
  it('renders the view inside the saved-filters provider and the page shell, with no plan gate', () => {
    render(<SavedFiltersPage />);

    const provider = screen.getByTestId('saved-filters-provider');
    expect(screen.getByRole('heading', { level: 1, name: 'Filtros salvos' })).toBeInTheDocument();
    expect(provider).toContainElement(screen.getByRole('heading', { level: 1 }));
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
  });
});
