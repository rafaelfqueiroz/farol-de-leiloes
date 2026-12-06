import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/test/render';
import { FavoritesProvider } from '../contexts/FavoritesContext';
import FavoritesView from './FavoritesView';

// Every card on the favourites page is a favourite: the heart removes it even when the list of
// codes did not load.
const env = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: env.push }) }));
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { _id: 'u1' }, isAuthenticated: true, loading: false }),
}));
vi.mock('@/app/components/account/AccountPrompt', () => ({
  useAccountPrompt: () => ({ show: vi.fn(), prompt: null }),
}));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));
vi.mock('./AuctionCard', () => ({
  default: ({
    auction,
    onToggleFavorite,
  }: {
    auction: { code: string };
    onToggleFavorite: () => void;
  }) => (
    <button type="button" onClick={onToggleFavorite}>
      {`coração ${auction.code}`}
    </button>
  ),
}));

let calls: Array<{ url: string; method: string }>;

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (url === '/api/favorites/codes')
        return { ok: false, status: 500, json: async () => ({ code: 'INTERNAL', context: {} }) };
      if (method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) };
      if (url.startsWith('/api/favorites?'))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [{ code: 'A1', active: true, addedAt: null, auction: { code: 'A1' } }],
            total: 1,
            page: 1,
            pageSize: 20,
          }),
        };
      throw new Error(`unexpected request ${method} ${url}`);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FavoritesView with the codes failing to load', () => {
  it('sends DELETE, not POST, when the heart of a listed favourite is clicked', async () => {
    const user = userEvent.setup();
    render(
      <FavoritesProvider>
        <FavoritesView />
      </FavoritesProvider>,
    );

    await user.click(await screen.findByRole('button', { name: 'coração A1' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    expect(calls).toContainEqual({ url: '/api/favorites/A1', method: 'DELETE' });
  });
});
