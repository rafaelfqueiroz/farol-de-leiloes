import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/test/render';
import FavoritesPage from './page';

vi.mock('@/app/components/FavoritesView', () => ({
  default: () => <h1>Leilões favoritos</h1>,
}));

describe('favourites page (/favorites)', () => {
  it('renders the favourites view, with no plan gate, inside the page shell', () => {
    render(<FavoritesPage />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Leilões favoritos' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
  });
});
