import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FavoritesProvider, useFavorites } from '@/app/contexts/FavoritesContext';
import { auctionRecord } from '@/test/auction-record';
import { renderWithProviders as render } from '@/test/render';
import AuctionCard from './AuctionCard';

// SPEC-005 BR-005-02, BR-005-03: the heart is there for a visitor too; pressing it invites them to
// sign in and saves nothing. Any signed-in account may favourite, on any plan (no tier gate).
const env = vi.hoisted(() => ({ push: vi.fn(), auth: { user: null as { _id: string } | null } }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: env.push }),
  usePathname: () => '/search',
  useSearchParams: () => new URLSearchParams('state=RN'),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));

const fetchMock = vi.fn();

beforeEach(() => {
  env.push.mockReset();
  env.auth = { user: null };
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

function ConnectedCard() {
  const { isFavorite, toggleFavorite } = useFavorites();
  const auction = auctionRecord();
  return (
    <AuctionCard
      auction={auction}
      isFavorite={isFavorite(auction.code)}
      onToggleFavorite={() => toggleFavorite(auction)}
    />
  );
}

describe('AuctionCard heart for a visitor', () => {
  it('opens the account prompt with the way back and requests nothing', async () => {
    const user = userEvent.setup();
    render(
      <FavoritesProvider>
        <ConnectedCard />
      </FavoritesProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Favoritar: Casa em Ponta Negra' }));

    expect(await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute(
      'href',
      '/login?next=%2Fsearch%3Fstate%3DRN',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(env.push).not.toHaveBeenCalled();
  });
});
