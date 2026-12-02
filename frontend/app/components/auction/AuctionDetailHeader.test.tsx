import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auctionRecord } from '@/test/auction-record';
import { axe, renderWithProviders } from '@/test/render';
import AuctionDetailHeader from './AuctionDetailHeader';

const env = vi.hoisted(() => ({ toggleFavorite: vi.fn(), favorites: [] as string[] }));
vi.mock('@/app/contexts/FavoritesContext', () => ({
  useFavorites: () => ({
    isFavorite: (code: string) => env.favorites.includes(code),
    toggleFavorite: env.toggleFavorite,
  }),
}));

beforeEach(() => {
  env.toggleFavorite.mockReset();
  env.favorites = [];
  window.history.replaceState(null, '', '/auction/1444400000001?returnUrl=https://other.test');
});

// SPEC-005 frame "Imóvel ativo": identity and actions. BR-005-02: the heart is always offered.
describe('AuctionDetailHeader', { timeout: 30_000 }, () => {
  it('names the property by type, neighbourhood and city, over the code and modalidade', () => {
    renderWithProviders(
      <AuctionDetailHeader
        auction={auctionRecord({
          address: { neighborhood: 'Nova Parnamirim', city: 'Parnamirim', state: 'RN' },
        })}
      />,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Casa em Nova Parnamirim, Parnamirim/RN' }),
    ).toBeVisible();
    expect(screen.getByText('Imóvel nº 1444400000001 · Leilão SFI')).toBeVisible();
  });

  it('leaves the modalidade out when the API listed no phase', () => {
    renderWithProviders(
      <AuctionDetailHeader auction={auctionRecord({ phases: [], currentPhase: null })} />,
    );

    expect(screen.getByText('Imóvel nº 1444400000001')).toBeVisible();
  });

  it('links the first breadcrumb to /search and never reads the address (#130)', () => {
    renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);

    const nav = screen.getByRole('navigation', { name: 'Você está em' });
    expect(screen.getByRole('link', { name: 'Buscar imóveis' })).toHaveAttribute('href', '/search');
    expect(nav).not.toHaveTextContent('other.test');
    expect(
      screen.getByText('Casa em Ponta Negra, Natal/RN', { selector: '[aria-current]' }),
    ).toBeVisible();
  });

  it('adds to the favourites and leaves a visitor to the context (the account prompt)', async () => {
    const auction = auctionRecord();
    renderWithProviders(<AuctionDetailHeader auction={auction} />);

    const heart = screen.getByRole('button', { name: 'Adicionar aos favoritos' });
    expect(heart).toHaveAttribute('aria-pressed', 'false');
    await userEvent.setup().click(heart);

    expect(env.toggleFavorite).toHaveBeenCalledWith(auction);
  });

  it('offers to remove a property that is already a favourite', () => {
    env.favorites = ['1444400000001'];
    renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);

    expect(screen.getByRole('button', { name: 'Remover dos favoritos' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows no simulation or legal-analysis action: they have no destination yet', () => {
    renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);

    expect(screen.queryByText(/Simular/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Análise jurídica/)).not.toBeInTheDocument();
  });

  it('passes axe', async () => {
    const { container } = renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
