import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import AuctionNotFound from './not-found';

const nav = vi.hoisted(() => ({ pathname: '/auction/8555500000000' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

beforeEach(() => {
  nav.pathname = '/auction/8555500000000';
});

// SPEC-005 frame "Imóvel não encontrado" (BR-005-24): the title is the only h1; the number typed
// comes from the route.
describe('AuctionNotFound', () => {
  it('names the number from the route and links back to the search', async () => {
    const { container } = renderWithProviders(<AuctionNotFound />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Imóvel não encontrado' })).toBeVisible();
    expect(screen.getByText('Não temos nenhum imóvel com o número 8555500000000.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Buscar imóveis' })).toHaveAttribute('href', '/search');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('never echoes a segment that is not a Caixa number (SC-17)', () => {
    nav.pathname = '/auction/<script>alert(1)</script>';
    renderWithProviders(<AuctionNotFound />);

    expect(screen.getByText('Não temos nenhum imóvel com este número.')).toBeVisible();
    expect(screen.queryByText(/script/)).not.toBeInTheDocument();
  });
});
