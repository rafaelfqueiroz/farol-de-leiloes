import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuctionRecord } from '@/lib/auction';
import { renderWithProviders as render } from '@/test/render';
import { FavoritesProvider, useFavorites } from './FavoritesContext';

// SPEC-005 BR-005-02, BR-005-03: a visitor who favourites gets the account prompt, and nothing is
// saved or requested for them.
const env = vi.hoisted(() => ({ push: vi.fn(), auth: { user: null as { _id: string } | null } }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: env.push }),
  usePathname: () => '/auction/ABC123',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('./AuthContext', () => ({ useAuth: () => env.auth }));

const fetchMock = vi.fn();

beforeEach(() => {
  env.push.mockReset();
  env.auth = { user: null };
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

function Heart() {
  const { toggleFavorite } = useFavorites();
  return (
    <button type="button" onClick={() => toggleFavorite({ code: 'ABC123' } as AuctionRecord)}>
      Favoritar
    </button>
  );
}

describe('FavoritesProvider for a visitor', () => {
  it('opens the account prompt, with the way back, instead of going to /login', async () => {
    const user = userEvent.setup();
    render(
      <FavoritesProvider>
        <Heart />
      </FavoritesProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Favoritar' }));

    expect(await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute(
      'href',
      '/login?next=%2Fauction%2FABC123',
    );
    expect(env.push).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Agora não' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
