import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/pt-BR.json';
import { auctionRecord } from '@/test/auction-record';
import { axe, renderWithProviders as render } from '@/test/render';
import FavoritesView from './FavoritesView';

// AR-35: the favourites page reads the paginated list, 20 cards at a time, and reloads when the
// favourites change anywhere else. SPEC-007 BR-007-05, DL-007-09: the list is the WHOLE list,
// active first, then the ones that are gone, each group newest first (the server orders it), and
// BR-007-03: removing is at once and can be undone.
const env = vi.hoisted(() => ({
  favorites: {
    favoriteCodes: [] as string[],
    loading: false,
    accountKey: 'a' as string | null,
    toggleFavorite: vi.fn(),
    removeFavorite: vi.fn<(code: string) => Promise<boolean>>(async () => true),
    addFavorite: vi.fn<(code: string) => Promise<boolean>>(async () => true),
  },
  auth: { isAuthenticated: true, loading: false },
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: env.push }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('../contexts/FavoritesContext', () => ({ useFavorites: () => env.favorites }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

type Answer = { status: number; body: unknown; gate?: Promise<void> };
let answers: Answer[];
let urls: string[];

/** A listing item as `GET /api/favorites?includeUnavailable=true` answers it (BR-007-05). */
const item = (code: string, kind: 'active' | 'gone' | 'missing' = 'active') => ({
  code,
  active: kind === 'active',
  addedAt: '2026-12-01T10:00:00.000Z',
  auction:
    kind === 'missing'
      ? null
      : auctionRecord({
          code,
          address: { neighborhood: `Bairro ${code}`, city: 'Natal', state: 'RN' },
          active: kind === 'active',
          available: kind === 'active',
        }),
});
const many = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => item(`A${from + i}`));
const page = (items: unknown[], total = items.length, pageNumber = 1) => ({
  status: 200,
  body: { items, total, page: pageNumber, pageSize: 20 },
});
const card = (code: string) =>
  screen.getByRole('heading', { level: 3, name: `Casa em Bairro ${code}` });

beforeEach(() => {
  answers = [];
  urls = [];
  env.auth = { isAuthenticated: true, loading: false };
  env.favorites = {
    favoriteCodes: ['A0'],
    loading: false,
    accountKey: 'a',
    toggleFavorite: vi.fn(),
    removeFavorite: vi.fn(async () => true),
    addFavorite: vi.fn(async () => true),
  };
  env.push.mockReset();
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url);
      const answer = answers.shift();
      if (!answer) throw new Error(`unexpected request ${url}`);
      if (answer.gate) await answer.gate;
      return { ok: answer.status < 400, status: answer.status, json: async () => answer.body };
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FavoritesView', () => {
  it('asks for the whole list, the unavailable ones too, 20 at a time, and shows the total', async () => {
    answers = [page(many(0, 20), 45)];
    render(<FavoritesView />);

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' }),
    ).toBeVisible();
    expect(urls).toEqual(['/api/favorites?page=1&pageSize=20&includeUnavailable=true']);
    expect(
      screen.getByText(
        '45 leilões marcados como favoritos, os disponíveis primeiro; em cada grupo, os mais recentes primeiro.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('navigation')).toBeInTheDocument();
  });

  it('says one favourite in the singular', async () => {
    answers = [page([item('A0')])];
    render(<FavoritesView />);

    expect(await screen.findByText('1 leilão marcado como favorito.')).toBeVisible();
  });

  it.each(['light', 'dark'] as const)(
    'puts the unavailable group after the active cards, and passes axe (%s)',
    async (scheme) => {
      answers = [page([item('A1'), item('A2'), item('G1', 'gone'), item('M1', 'missing')])];
      const { container } = render(<FavoritesView />, { scheme });
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A1' });

      const group = screen.getByRole('heading', { level: 2, name: /Não estão mais disponíveis/ });
      const order = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
      expect(order).toEqual([
        'Casa em Bairro A1',
        'Casa em Bairro A2',
        'Casa em Bairro G1',
        'Imóvel M1 não está mais na base da Caixa',
      ]);
      // document order: the active cards, then the group heading, then the group's cards
      expect(
        card('A2').compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        group.compareDocumentPosition(card('G1')) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.getByText('Não está mais disponível')).toBeVisible();
      expect(screen.getByText('Só guardamos o número do imóvel.')).toBeVisible();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('has no group heading when every favourite on the page is active', async () => {
    answers = [page(many(0, 3))];
    render(<FavoritesView />);

    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' });
    expect(
      screen.queryByRole('heading', { level: 2, name: /Não estão mais disponíveis/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Disponíveis' })).toBeInTheDocument();
  });

  it('shows only the group when the page holds nothing but the unavailable ones (a later page)', async () => {
    answers = [page([item('G1', 'gone'), item('M1', 'missing'), item('G2', 'gone')], 23, 2)];
    render(<FavoritesView />);

    await screen.findByRole('heading', { level: 2, name: /Não estão mais disponíveis/ });
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(screen.queryByText('Lance mínimo atual')).not.toBeInTheDocument();
  });

  it('names the unavailable group without a count: the API does not give the size of the group', async () => {
    answers = [page([item('G1', 'gone'), item('G2', 'gone')], 25, 2)];
    render(<FavoritesView />);

    const group = await screen.findByRole('heading', {
      level: 2,
      name: 'Não estão mais disponíveis',
    });
    expect(group).toHaveTextContent(/^Não estão mais disponíveis$/);
  });

  it('shows the tail of the active group and the start of the unavailable one on the same page', async () => {
    answers = [page([item('A19'), item('G1', 'gone')], 21, 2)];
    render(<FavoritesView />);

    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A19' });
    expect(
      screen.getByRole('heading', { level: 2, name: /Não estão mais disponíveis/ }),
    ).toBeInTheDocument();
  });

  it('loads the next page from the pagination control', async () => {
    const user = userEvent.setup();
    answers = [page(many(0, 20), 45), page(many(20, 20), 45, 2)];
    render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' });

    await user.click(screen.getByRole('button', { name: /page 2|página 2/i }));

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A20' }),
    ).toBeVisible();
    expect(urls[1]).toBe('/api/favorites?page=2&pageSize=20&includeUnavailable=true');
  });

  it('has no pagination for a single page', async () => {
    answers = [page(many(0, 3))];
    render(<FavoritesView />);

    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' });
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('reloads the list when the favourite codes change elsewhere', async () => {
    answers = [page(many(0, 2)), page(many(0, 1))];
    const { rerender } = render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A1' });

    env.favorites = { ...env.favorites, favoriteCodes: ['A0', 'A1'] };
    await act(async () => {
      rerender(<FavoritesView />);
    });

    await waitFor(() => expect(screen.queryByText('Casa em Bairro A1')).not.toBeInTheDocument());
    expect(urls).toHaveLength(2);
  });

  it('steps back a page when the page it was on is now empty', async () => {
    const user = userEvent.setup();
    answers = [
      page(many(0, 20), 21),
      page(many(20, 1), 21, 2),
      page([], 20, 2),
      page(many(0, 20), 20),
    ];
    const { rerender } = render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' });
    await user.click(screen.getByRole('button', { name: /page 2|página 2/i }));
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A20' });

    env.favorites = { ...env.favorites, favoriteCodes: [] };
    await act(async () => {
      rerender(<FavoritesView />);
    });

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' }),
    ).toBeVisible();
    expect(urls.at(-1)).toBe('/api/favorites?page=1&pageSize=20&includeUnavailable=true');
  });

  it('has one h1 and no <main> of its own', async () => {
    answers = [page(many(0, 3))];
    render(<FavoritesView />);

    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Leilões favoritos');
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
  });

  it('does not fetch while the favourites context is still loading, or when signed out', async () => {
    env.favorites = { ...env.favorites, loading: true };
    const { unmount } = render(<FavoritesView />);
    unmount();
    env.favorites = { ...env.favorites, loading: false };
    env.auth = { isAuthenticated: false, loading: false };
    render(<FavoritesView />);

    expect(urls).toEqual([]);
    expect(env.push).toHaveBeenCalledWith('/login');
  });
});

describe('FavoritesView states (DS-19)', () => {
  it.each(['light', 'dark'] as const)(
    'shows skeletons in the card shape under an h1 only screen readers get, and passes axe (%s)',
    async (scheme) => {
      answers = [page(many(0, 1))];
      const { container } = render(<FavoritesView />, { scheme });

      expect(
        screen.getByRole('heading', { level: 1, name: 'Leilões favoritos' }),
      ).toBeInTheDocument();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('status', { name: 'Carregando favoritos' })).toHaveAttribute(
        'aria-busy',
        'true',
      );
      expect(await axe(container)).toHaveNoViolations();
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' });
      expect(
        screen.queryByRole('status', { name: 'Carregando favoritos' }),
      ).not.toBeInTheDocument();
    },
  );

  it.each(['light', 'dark'] as const)(
    'shows the empty state with a way to search, and passes axe (%s)',
    async (scheme) => {
      answers = [page([], 0)];
      const { container } = render(<FavoritesView />, { scheme });

      expect(
        await screen.findByRole('heading', { level: 2, name: 'Você ainda não tem favoritos' }),
      ).toBeVisible();
      expect(screen.getByText('Nenhum leilão marcado como favorito')).toBeVisible();
      expect(screen.getByRole('link', { name: 'Buscar imóveis' })).toHaveAttribute(
        'href',
        '/search',
      );
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it.each(['light', 'dark'] as const)(
    'shows an alert with a retry that loads the list again, under one h1, and passes axe (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      answers = [{ status: 500, body: { code: 'INTERNAL_ERROR' } }, page(many(0, 2))];
      const { container } = render(<FavoritesView />, { scheme });

      expect(await screen.findByRole('alert')).toBeVisible();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(await axe(container)).toHaveNoViolations();

      await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));

      expect(
        await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' }),
      ).toBeVisible();
      expect(urls).toHaveLength(2);
    },
  );

  it('shows the message of the error code when the list fails (AR-39)', async () => {
    answers = [
      { status: 403, body: { code: 'PLAN_NOT_ALLOWED', context: { requiredRoles: ['standard'] } } },
    ];
    render(<FavoritesView />);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.PLAN_NOT_ALLOWED);
  });
});

// BR-007-03, BR-007-04, DS-17: removing is at once, with no dialog, and "Desfazer" puts the card
// back where it was.
describe('FavoritesView removing and undoing', () => {
  it.each(['light', 'dark'] as const)(
    'removes at once from the heart, says so with a "Desfazer" and passes axe (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      answers = [page([item('A1'), item('A2'), item('A3')])];
      const { container } = render(<FavoritesView />, { scheme });
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A2' });

      await user.click(
        screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A2' }),
      );

      expect(env.favorites.removeFavorite).toHaveBeenCalledWith('A2');
      expect(screen.queryByText('Casa em Bairro A2')).not.toBeInTheDocument();
      expect(await screen.findByRole('status')).toHaveTextContent('Imóvel removido dos favoritos.');
      expect(screen.getByRole('button', { name: 'Desfazer' })).toBeVisible();
      expect(screen.getByText(/2 leilões marcados como favoritos/)).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('puts the card back in its place, calls the API once and does not reload the list', async () => {
    const user = userEvent.setup();
    answers = [page([item('A1'), item('A2'), item('A3'), item('G1', 'gone')])];
    env.favorites.favoriteCodes = ['A1', 'A2', 'A3', 'G1'];
    const { rerender } = render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A2' });

    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A2' }),
    );
    // what the real context does once the DELETE worked
    env.favorites = { ...env.favorites, favoriteCodes: ['A1', 'A3', 'G1'] };
    await act(async () => {
      rerender(<FavoritesView />);
    });
    await user.click(await screen.findByRole('button', { name: 'Desfazer' }));
    env.favorites = { ...env.favorites, favoriteCodes: ['A1', 'A3', 'G1', 'A2'] };
    await act(async () => {
      rerender(<FavoritesView />);
    });

    expect(env.favorites.addFavorite).toHaveBeenCalledTimes(1);
    expect(env.favorites.addFavorite).toHaveBeenCalledWith('A2');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Casa em Bairro A1',
      'Casa em Bairro A2',
      'Casa em Bairro A3',
      'Casa em Bairro G1',
    ]);
    expect(screen.getByText(/4 leilões marcados como favoritos/)).toBeVisible();
    expect(urls).toHaveLength(1);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Desfazer' })).not.toBeInTheDocument(),
    );
  });

  it('removes a withdrawn card from its written button, and the group heading goes with the last one', async () => {
    const user = userEvent.setup();
    answers = [page([item('A1'), item('G1', 'gone')])];
    render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro G1' });

    await user.click(screen.getByRole('button', { name: 'Remover dos favoritos' }));

    expect(env.favorites.removeFavorite).toHaveBeenCalledWith('G1');
    expect(
      screen.queryByRole('heading', { level: 2, name: /Não estão mais disponíveis/ }),
    ).not.toBeInTheDocument();
  });

  // BR-007-04: the API refuses to favourite a property that is no longer in the base, so there is
  // nothing to undo; the toast only confirms
  it('removes the card of a property gone from the base and offers no "Desfazer"', async () => {
    const user = userEvent.setup();
    answers = [page([item('A1'), item('G1', 'gone'), item('M1', 'missing')])];
    render(<FavoritesView />);
    await screen.findByText('Imóvel M1 não está mais na base da Caixa');

    await user.click(screen.getByRole('button', { name: 'Remover dos favoritos: imóvel M1' }));

    expect(env.favorites.removeFavorite).toHaveBeenCalledWith('M1');
    expect(screen.queryByText('Imóvel M1 não está mais na base da Caixa')).not.toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Imóvel removido dos favoritos.');
    expect(screen.queryByRole('button', { name: 'Desfazer' })).not.toBeInTheDocument();
  });

  it('keeps the card and shows no toast when the removal fails', async () => {
    const user = userEvent.setup();
    env.favorites.removeFavorite = vi.fn(async () => false);
    answers = [page([item('A1'), item('A2')])];
    render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A2' });

    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A2' }),
    );

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A2' }),
    ).toBeVisible();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText(/2 leilões marcados como favoritos/)).toBeVisible();
  });

  it('keeps the card out and shows no second toast when "Desfazer" fails', async () => {
    const user = userEvent.setup();
    env.favorites.addFavorite = vi.fn(async () => false);
    answers = [page([item('A1'), item('A2')])];
    render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A2' });
    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A2' }),
    );

    await user.click(await screen.findByRole('button', { name: 'Desfazer' }));

    expect(env.favorites.addFavorite).toHaveBeenCalledWith('A2');
    expect(screen.queryByText('Casa em Bairro A2')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  });

  it('shows the empty state after the last favourite goes, with the toast, and undo brings it back', async () => {
    const user = userEvent.setup();
    answers = [page([item('A1')])];
    render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A1' });

    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A1' }),
    );

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Você ainda não tem favoritos' }),
    ).toBeVisible();
    expect(
      within(screen.getByRole('status')).getByRole('button', { name: 'Desfazer' }),
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Desfazer' }));

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A1' }),
    ).toBeVisible();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('loads the page before when the last card of a later page is removed', async () => {
    const user = userEvent.setup();
    answers = [page(many(0, 20), 21), page([item('A20')], 21, 2)];
    render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' });
    await user.click(screen.getByRole('button', { name: /page 2|página 2/i }));
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A20' });
    answers = [page([], 20, 2), page(many(0, 20), 20)];

    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A20' }),
    );

    await waitFor(() =>
      expect(urls.at(-1)).toBe('/api/favorites?page=1&pageSize=20&includeUnavailable=true'),
    );
    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' }),
    ).toBeVisible();
  });

  // AR-35: the page's own change to the codes must not cancel a load that is still on its way
  it('shows the page it was loading when the page itself removes a card meanwhile', async () => {
    const user = userEvent.setup();
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    env.favorites.favoriteCodes = ['A0', 'A1'];
    answers = [page(many(0, 20), 45), { ...page(many(20, 20), 45, 2), gate }];
    const { rerender } = render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A1' });

    await user.click(screen.getByRole('button', { name: /page 2|página 2/i }));
    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A1' }),
    );
    env.favorites = { ...env.favorites, favoriteCodes: ['A0'] };
    await act(async () => {
      rerender(<FavoritesView />);
    });
    await act(async () => {
      open();
    });

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A20' }),
    ).toBeVisible();
    expect(urls).toHaveLength(2);
  });

  it('does not reload for two removals made before the first one is answered', async () => {
    const user = userEvent.setup();
    const resolvers: Array<(done: boolean) => void> = [];
    env.favorites.removeFavorite = vi.fn(
      () => new Promise<boolean>((resolve) => resolvers.push(resolve)),
    );
    env.favorites.favoriteCodes = ['A1', 'A2', 'A3'];
    answers = [page([item('A1'), item('A2'), item('A3')])];
    const { rerender } = render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A1' });

    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A1' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A2' }),
    );
    // the context answers one DELETE after the other
    for (const codes of [['A2', 'A3'], ['A3']]) {
      env.favorites = { ...env.favorites, favoriteCodes: codes };
      await act(async () => {
        resolvers.shift()?.(true);
        rerender(<FavoritesView />);
      });
    }

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A3' }),
    ).toBeVisible();
    expect(screen.queryByText('Casa em Bairro A1')).not.toBeInTheDocument();
    expect(screen.queryByText('Casa em Bairro A2')).not.toBeInTheDocument();
    expect(urls).toHaveLength(1);
  });

  // DS-21: every removal gets its own time to reach "Desfazer", not what is left of the last one's
  it('gives a second removal its own 12 s for "Desfazer"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      answers = [page([item('A1'), item('A2'), item('A3')])];
      render(<FavoritesView />);
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A1' });

      await user.click(
        screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A1' }),
      );
      await screen.findByRole('button', { name: 'Desfazer' });
      await act(async () => {
        vi.advanceTimersByTime(11_000);
      });
      await user.click(
        screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A2' }),
      );
      // React renders the second toast now, before the first one's 12 s are up
      await act(async () => {
        await Promise.resolve();
      });
      // 13 s after the first removal, then long enough for an exit transition to have ended
      await act(async () => {
        vi.advanceTimersByTime(2_000);
      });
      await act(async () => {
        vi.advanceTimersByTime(1_000);
      });

      expect(screen.getByRole('button', { name: 'Desfazer' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // AR-35: a load that left before the DELETE can still answer with the removed favourite
  it('does not bring back a card removed while a load was on its way', async () => {
    const user = userEvent.setup();
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    env.favorites.favoriteCodes = ['A0', 'A1'];
    answers = [page(many(0, 20), 45), { ...page([item('A1'), ...many(21, 19)], 45, 2), gate }];
    const { rerender } = render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A1' });

    await user.click(screen.getByRole('button', { name: /page 2|página 2/i }));
    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A1' }),
    );
    env.favorites = { ...env.favorites, favoriteCodes: ['A0'] };
    await act(async () => {
      rerender(<FavoritesView />);
    });
    await act(async () => {
      open();
    });

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A21' }),
    ).toBeVisible();
    expect(screen.queryByText('Casa em Bairro A1')).not.toBeInTheDocument();
    expect(screen.getByText(/44 leilões marcados como favoritos/)).toBeVisible();
  });

  // AR-35: with 21 favourites, removing one leaves 20; the pager stays while the undo window is
  // open, and the page is read again when it closes so the 21st shows up
  it('keeps the pager while the undo window is open and refills the page when it closes', async () => {
    const user = userEvent.setup();
    answers = [page(many(0, 20), 21), page(many(1, 20), 20)];
    render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' });

    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A0' }),
    );
    await screen.findByRole('button', { name: 'Desfazer' });

    expect(screen.getByRole('navigation')).toBeInTheDocument();
    expect(urls).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Fechar' }));

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A20' }),
    ).toBeVisible();
    expect(urls).toHaveLength(2);
    await waitFor(() => expect(screen.queryByRole('navigation')).not.toBeInTheDocument());
  });

  it('does not reload when the removal was undone', async () => {
    const user = userEvent.setup();
    answers = [page(many(0, 20), 21)];
    render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' });

    await user.click(
      screen.getByRole('button', { name: 'Remover dos favoritos: Casa em Bairro A0' }),
    );
    await user.click(await screen.findByRole('button', { name: 'Desfazer' }));

    expect(
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A0' }),
    ).toBeVisible();
    expect(urls).toHaveLength(1);
    expect(screen.getByRole('navigation')).toBeInTheDocument();
  });
});

describe('FavoritesView when another account takes over with the page open (SC-02)', () => {
  const REMOVE_A2 = 'Remover dos favoritos: Casa em Bairro A2';
  const titles = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
  // the next account's own list holds neither of the previous one's cards
  const nextList = () => page([item('B1'), item('B2')]);
  const toastIsGone = () => {
    expect(screen.queryByRole('button', { name: 'Desfazer' })).not.toBeInTheDocument();
    expect(screen.queryByText('Imóvel removido dos favoritos.')).not.toBeInTheDocument();
  };

  // A shortcut: the key and the codes are set in one update here. The provider changes the key
  // first and clears the lists in the layout effect of the same commit, before anything is painted.
  async function signInAs(rerender: (ui: React.ReactElement) => void, accountKey: string | null) {
    env.auth = { isAuthenticated: accountKey !== null, loading: false };
    env.favorites = {
      ...env.favorites,
      accountKey,
      favoriteCodes: accountKey === null ? [] : ['B1', 'B2'],
    };
    await act(async () => {
      rerender(<FavoritesView />);
    });
  }

  async function openAndRemoveA2() {
    const user = userEvent.setup();
    env.favorites.favoriteCodes = ['A1', 'A2'];
    answers = [page([item('A1'), item('A2')])];
    const view = render(<FavoritesView />);
    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro A2' });
    await user.click(screen.getByRole('button', { name: REMOVE_A2 }));
    return { user, ...view };
  }

  const deferred = () => {
    let resolve!: (done: boolean) => void;
    const promise = new Promise<boolean>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };

  it.each<[string, (string | null)[]]>([
    ['another account takes over', ['b']],
    ['a sign-out and another sign-in', [null, 'b']],
  ])('drops the pending "Desfazer" when %s', async (_name, next) => {
    const { rerender } = await openAndRemoveA2();
    expect(await screen.findByRole('button', { name: 'Desfazer' })).toBeVisible();
    answers = [nextList()];

    for (const accountKey of next) {
      await signInAs(rerender, accountKey);
      toastIsGone();
    }

    await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro B1' });
    expect(titles()).toEqual(['Casa em Bairro B1', 'Casa em Bairro B2']);
    expect(env.favorites.addFavorite).not.toHaveBeenCalled();
  });

  it.each([
    ['done', true],
    ['refused', false],
  ])(
    'ignores a removal of the previous account answered (%s) after the change',
    async (_name, done) => {
      const answer = deferred();
      env.favorites.removeFavorite = vi.fn(() => answer.promise);
      const { rerender } = await openAndRemoveA2();
      answers = [nextList()];
      await signInAs(rerender, 'b');
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro B1' });

      await act(async () => {
        answer.resolve(done);
      });

      toastIsGone();
      expect(titles()).toEqual(['Casa em Bairro B1', 'Casa em Bairro B2']);
      expect(screen.getByText(/2 leilões marcados como favoritos/)).toBeVisible();
    },
  );

  it.each([
    ['done', true],
    ['refused', false],
  ])(
    'ignores a "Desfazer" of the previous account answered (%s) after the change',
    async (_name, done) => {
      const answer = deferred();
      env.favorites.addFavorite = vi.fn(() => answer.promise);
      const { user, rerender } = await openAndRemoveA2();
      await user.click(await screen.findByRole('button', { name: 'Desfazer' }));
      answers = [nextList()];
      await signInAs(rerender, 'b');
      await screen.findByRole('heading', { level: 3, name: 'Casa em Bairro B1' });
      const reads = urls.length;

      await act(async () => {
        answer.resolve(done);
      });

      toastIsGone();
      expect(titles()).toEqual(['Casa em Bairro B1', 'Casa em Bairro B2']);
      expect(urls).toHaveLength(reads);
      expect(env.favorites.addFavorite).toHaveBeenCalledTimes(1);
    },
  );
});
