import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { ApiError } from '@/lib/api-error';
import { auctionRecord } from '@/test/auction-record';
import { axe, renderWithProviders as render } from '@/test/render';
import SearchView, { COUNT_DELAY_MS } from './SearchView';

// SPEC-005 BR-005-01..BR-005-17 (frame search.html): the URL is the only state of the page.
const env = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const store = {
    url: '/search',
    set(url: string) {
      store.url = url;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    store,
    pushed: [] as string[],
    replaced: [] as string[],
    auth: { isAuthenticated: false },
    favorites: {
      isFavorite: ((): boolean => false) as (code: string) => boolean,
      toggleFavorite: vi.fn(),
    },
    saved: {
      savedFilters: [] as unknown[],
      loading: false,
      loadFailed: false,
      isAuthenticated: false as boolean,
      accountKey: null as string | null,
      saveFilter: vi.fn(),
      setFilterAlerts: vi.fn(),
      deleteFilter: vi.fn(),
      refreshFilters: vi.fn(),
    },
  };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/search',
  useSearchParams: () => {
    const url = useSyncExternalStore(
      env.store.subscribe,
      () => env.store.url,
      () => env.store.url,
    );
    return useMemo(() => new URLSearchParams(url.split('?')[1] ?? ''), [url]);
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('@/app/contexts/FavoritesContext', () => ({ useFavorites: () => env.favorites }));
vi.mock('@/app/contexts/SavedFiltersContext', () => ({
  SavedFiltersProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSavedFilters: () => env.saved,
}));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const UPDATED_AT = '2026-12-01T10:42:00.000Z';
const CITIES = ['Natal', 'Parnamirim', 'Mossoró'];
const NEIGHBORHOODS: Record<string, string[]> = {
  Natal: ['Candelária', 'Ponta Negra'],
  Parnamirim: ['Emaús', 'Nova Parnamirim'],
};

type Reply = { status: number; body: unknown };
let urls: string[];
let searchReply: (params: URLSearchParams) => Reply | Promise<Reply>;

const list = (total: number, page = 1, pageSize = 20): Reply => ({
  status: 200,
  body: {
    items: [
      auctionRecord({ code: '9000000000011' }),
      auctionRecord({
        code: '9000000000014',
        occupancy: null,
        address: { neighborhood: 'Emaús', city: 'Parnamirim', state: 'RN' },
      }),
    ],
    total,
    page,
    pageSize,
  },
});

beforeEach(() => {
  urls = [];
  env.store.url = '/search';
  env.pushed = [];
  env.replaced = [];
  env.auth = { isAuthenticated: false };
  env.favorites = { isFavorite: () => false, toggleFavorite: vi.fn() };
  env.saved = {
    savedFilters: [],
    loading: false,
    loadFailed: false,
    isAuthenticated: false,
    accountKey: null,
    saveFilter: vi.fn(),
    setFilterAlerts: vi.fn(),
    deleteFilter: vi.fn(),
    refreshFilters: vi.fn(),
  };
  searchReply = () => list(2);
  // the App Router follows pushState and replaceState: the page writes the address through them
  vi.spyOn(window.history, 'pushState').mockImplementation((_state, _title, url) => {
    env.pushed.push(String(url));
    env.store.set(String(url));
  });
  vi.spyOn(window.history, 'replaceState').mockImplementation((_state, _title, url) => {
    env.replaced.push(String(url));
    env.store.set(String(url));
  });
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url);
      const [path, query = ''] = url.split('?');
      const params = new URLSearchParams(query);
      let reply: Reply;
      if (path === '/api/search') reply = await searchReply(params);
      else if (path === '/api/auctions/options/cities')
        reply = { status: 200, body: { cities: CITIES } };
      else if (path === '/api/auctions/neighborhoods') {
        reply = {
          status: 200,
          body: { neighborhoods: params.getAll('city').flatMap((c) => NEIGHBORHOODS[c] ?? []) },
        };
      } else if (path === '/api/auctions/options/property-types') {
        reply = { status: 200, body: { propertyTypes: ['Apartamento', 'Casa'] } };
      } else throw new Error(`unexpected request ${url}`);
      return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const searchCalls = () => urls.filter((u) => u.startsWith('/api/search'));
const lastSearch = () => searchCalls().at(-1);
const panel = () => screen.getByRole('complementary', { name: 'Filtros' });

/** The x of a chip removes the filter; a tap on its text does nothing. */
async function removeChip(user: ReturnType<typeof userEvent.setup>, name: string) {
  const chip = screen.getByRole('button', { name: `Remover filtro ${name}` });
  await user.click(chip.querySelector('.MuiChip-deleteIcon') as Element);
}

async function open(url = '/search', scheme: 'light' | 'dark' = 'light') {
  env.store.url = url;
  const view = render(<SearchView updatedAt={UPDATED_AT} />, { scheme });
  await screen.findByRole('heading', { level: 2, name: /imóve(l|is)$/ });
  await waitFor(() =>
    expect(screen.queryByRole('status', { name: 'Carregando imóveis' })).not.toBeInTheDocument(),
  );
  return view;
}

describe('SearchView: a visitor, no filters', () => {
  it('asks for the default search and shows the cards, the count and when it was updated', async () => {
    await open();

    expect(lastSearch()).toBe('/api/search?sort=date_asc&page=1&pageSize=20');
    expect(screen.getByRole('heading', { level: 1, name: 'Buscar imóveis' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: '2 imóveis' })).toBeVisible();
    expect(screen.getByText(/Atualizado em/)).toHaveTextContent(
      'Atualizado em 01/12/2026 07:42 (horário de Brasília)',
    );
    expect(screen.getAllByRole('article')).toHaveLength(2);
    // BR-005-27: the property with no occupancy stays, marked as such
    expect(screen.getByText('Ocupação não informada')).toBeVisible();
    // decision e: no natural-language box on this page
    expect(screen.queryByText(/IA/)).not.toBeInTheDocument();
    // the default sort and no chips
    expect(screen.getByLabelText('Ordenar por')).toHaveValue('date_asc');
    expect(screen.queryByRole('group', { name: 'Filtros aplicados' })).not.toBeInTheDocument();
    // a visitor has no saved filters
    expect(screen.queryByRole('button', { name: /Filtros salvos/ })).not.toBeInTheDocument();
  });

  it('leaves the update line out when there is no update yet, and the pager when one page holds all', async () => {
    env.store.url = '/search';
    render(<SearchView updatedAt={null} />);
    await screen.findByRole('heading', { name: '2 imóveis' });

    expect(screen.queryByText(/Atualizado em/)).not.toBeInTheDocument();
    expect(screen.getByText('1–2 de 2 imóveis')).toBeVisible();
    expect(screen.queryByLabelText('Por página')).not.toBeInTheDocument();
  });

  it('shows the skeleton while the results load', async () => {
    let release: (reply: Reply) => void = () => undefined;
    searchReply = () => new Promise<Reply>((resolve) => (release = resolve));
    env.store.url = '/search';
    render(<SearchView updatedAt={UPDATED_AT} />);

    expect(await screen.findByRole('status', { name: 'Carregando imóveis' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    // the filters stay usable meanwhile
    expect(within(panel()).getByLabelText('Estado')).toBeEnabled();

    await act(async () => release(list(2)));
    await screen.findByRole('heading', { name: '2 imóveis' });
    expect(screen.queryByRole('status', { name: 'Carregando imóveis' })).not.toBeInTheDocument();
  });
});

describe('SearchView: the URL is the state', () => {
  it('reads every filter, the sort and the page from the URL into the controls and the call', async () => {
    searchReply = () => list(60, 2, 20);
    await open(
      '/search?state=RN&city=Natal&city=Parnamirim&propertyType=Casa&modality=SFI_AUCTION&paymentMethods=FGTS&paymentMethods=FINANCING&occupancy=UNOCCUPIED&minPrice=100000&maxPrice=300000.50&minDiscount=30&sort=price_asc&page=2',
    );

    expect(lastSearch()).toBe(
      '/api/search?state=RN&city=Natal&city=Parnamirim&propertyType=Casa&modality=SFI_AUCTION&paymentMethods=FGTS&paymentMethods=FINANCING&occupancy=UNOCCUPIED&minPrice=100000&maxPrice=300000.50&minDiscount=30&sort=price_asc&page=2&pageSize=20',
    );
    const column = within(panel());
    expect(column.getByLabelText('Estado')).toHaveValue('RN');
    expect(column.getByLabelText('Cidades')).toHaveValue('Natal, Parnamirim');
    expect(column.getByRole('checkbox', { name: 'Casa' })).toBeChecked();
    expect(column.getByRole('checkbox', { name: 'Leilão SFI' })).toBeChecked();
    expect(column.getByRole('checkbox', { name: 'FGTS' })).toBeChecked();
    expect(column.getByRole('checkbox', { name: 'Financiamento' })).toBeChecked();
    expect(column.getByRole('radio', { name: 'Desocupado' })).toBeChecked();
    expect(column.getByLabelText('De')).toHaveValue('100.000');
    expect(column.getByLabelText('Até')).toHaveValue('300.000,50');
    expect(column.getByLabelText('Desconto mínimo')).toHaveValue('30');
    expect(screen.getByLabelText('Ordenar por')).toHaveValue('price_asc');
    const chips = within(screen.getByRole('group', { name: 'Filtros aplicados' }));
    expect(chips.getByRole('button', { name: 'Remover filtro Estado: RN' })).toBeVisible();
    expect(chips.getByRole('button', { name: 'Remover filtro Cidade: Natal' })).toBeVisible();
    expect(
      chips.getByRole('button', {
        name: /Remover filtro Lance mínimo atual: a partir de R\$\s100\.000,00/,
      }),
    ).toBeVisible();
    expect(
      chips.getByRole('button', { name: 'Remover filtro Desconto mínimo: 30%' }),
    ).toBeVisible();
    expect(
      chips.getByRole('button', { name: 'Remover filtro Ocupação: Desocupado' }),
    ).toBeVisible();
    expect(screen.getByText('21–40 de 60 imóveis')).toBeVisible();
  });

  it('drops what the search refuses instead of repairing it', async () => {
    await open('/search?state=RN&pageSize=7&minDiscount=45&modality=NOPE&sort=bogus&minPrice=abc');

    expect(lastSearch()).toBe('/api/search?state=RN&sort=date_asc&page=1&pageSize=20');
  });

  it('applies a filter at once, writes the canonical URL and starts again from page 1', async () => {
    const user = userEvent.setup();
    searchReply = () => list(60, 3, 20);
    await open('/search?page=3');

    await user.click(within(panel()).getByRole('checkbox', { name: 'FGTS' }));

    await waitFor(() => expect(env.pushed).toEqual(['/search?paymentMethods=FGTS']));
    await waitFor(() => expect(lastSearch()).toContain('paymentMethods=FGTS&sort=date_asc&page=1'));
  });

  it('applies the price range when a field is left (desktop column)', async () => {
    const user = userEvent.setup();
    await open();

    await user.type(within(panel()).getByLabelText('De'), '150000');
    expect(env.pushed).toEqual([]);
    await user.tab();

    await waitFor(() => expect(env.pushed).toEqual(['/search?minPrice=150000.00']));
  });

  it('applies the minimum discount, the occupancy and the modalidade', async () => {
    const user = userEvent.setup();
    await open();
    const column = within(panel());

    await user.selectOptions(column.getByLabelText('Desconto mínimo'), '40');
    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search?minDiscount=40'));
    await user.click(column.getByRole('radio', { name: 'Ocupado' }));
    await waitFor(() =>
      expect(env.pushed.at(-1)).toBe('/search?occupancy=OCCUPIED&minDiscount=40'),
    );
    await user.click(column.getByRole('checkbox', { name: 'Venda Online' }));
    await waitFor(() =>
      expect(env.pushed.at(-1)).toBe(
        '/search?modality=ONLINE_SALES&occupancy=OCCUPIED&minDiscount=40',
      ),
    );
    await user.click(column.getByRole('radio', { name: 'Qualquer' }));
    await waitFor(() =>
      expect(env.pushed.at(-1)).toBe('/search?modality=ONLINE_SALES&minDiscount=40'),
    );
  });

  it('follows Back and Forward: a new URL is a new search', async () => {
    await open('/search?state=RN');
    expect(lastSearch()).toContain('state=RN');

    act(() => env.store.set('/search?state=SP'));

    await waitFor(() => expect(lastSearch()).toContain('state=SP'));
    expect(within(panel()).getByLabelText('Estado')).toHaveValue('SP');
  });
});

describe('SearchView: cities and neighborhoods depend on their parent (BR-005-08, BR-005-09)', () => {
  it('keeps cities and neighborhoods off until their parent is chosen, with the reason', async () => {
    await open();
    const column = within(panel());

    expect(column.getByLabelText('Cidades')).toBeDisabled();
    expect(column.getByText('Escolha um estado primeiro.')).toBeVisible();
    expect(column.getByLabelText('Bairros')).toBeDisabled();
    expect(column.getByText('Escolha ao menos uma cidade.')).toBeVisible();
    expect(urls.some((u) => u.startsWith('/api/auctions/options/cities'))).toBe(false);
  });

  it('offers the cities of the state, then the neighborhoods of the cities', async () => {
    const user = userEvent.setup();
    await open('/search?state=RN');
    const column = within(panel());

    await waitFor(() => expect(column.getByLabelText('Cidades')).toBeEnabled());
    expect(urls).toContain('/api/auctions/options/cities?state=RN');
    await user.click(column.getByLabelText('Cidades'));
    await user.click(await screen.findByRole('option', { name: 'Natal' }));

    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search?state=RN&city=Natal'));
    await waitFor(() => expect(column.getByLabelText('Bairros')).toBeEnabled());
    expect(urls).toContain('/api/auctions/neighborhoods?state=RN&city=Natal');
  });

  it('clears the cities and neighborhoods when the state changes', async () => {
    const user = userEvent.setup();
    await open('/search?state=RN&city=Natal&neighborhood=Ponta+Negra');

    await user.selectOptions(within(panel()).getByLabelText('Estado'), 'SP');

    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search?state=SP'));
  });

  it('keeps only the neighborhoods that still belong to the cities left (chip removed)', async () => {
    const user = userEvent.setup();
    await open(
      '/search?state=RN&city=Natal&city=Parnamirim&neighborhood=Ponta+Negra&neighborhood=Emaús',
    );

    await removeChip(user, 'Cidade: Parnamirim');

    await waitFor(() =>
      expect(env.pushed.at(-1)).toBe('/search?state=RN&city=Natal&neighborhood=Ponta+Negra'),
    );
    expect(urls).toContain('/api/auctions/neighborhoods?state=RN&city=Natal');
  });

  it('keeps a change made while a neighborhood check is pending (BR-005-09)', async () => {
    const user = userEvent.setup();
    await open('/search?state=RN&city=Natal&city=Parnamirim&neighborhood=Candel%C3%A1ria');
    // the check for the cities left (Natal alone) is held until the test lets it go
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const lookup = vi.mocked(fetch);
    const real = lookup.getMockImplementation() as typeof fetch;
    lookup.mockImplementation(async (url, init) => {
      if (String(url) === '/api/auctions/neighborhoods?state=RN&city=Natal') await held;
      return real(url, init);
    });
    const column = within(panel());

    await user.click(column.getByLabelText('Cidades'));
    await user.click(await screen.findByRole('option', { name: 'Parnamirim' }));
    await user.keyboard('{Escape}');
    await user.click(column.getByRole('checkbox', { name: 'Venda Online' }));
    await waitFor(() => expect(env.pushed.at(-1)).toContain('modality='));
    release();

    await waitFor(() => {
      const last = env.pushed.at(-1) ?? '';
      expect(last).toContain('modality=');
      expect(last).not.toContain('Parnamirim');
      expect(last).toContain('city=Natal');
      expect(last).toContain('neighborhood=Candel%C3%A1ria');
    });
  });

  it('drops the neighborhoods it cannot check', async () => {
    const user = userEvent.setup();
    await open('/search?state=RN&city=Natal&city=Parnamirim&neighborhood=Ponta+Negra');
    const lookup = vi.mocked(fetch);
    const real = lookup.getMockImplementation() as typeof fetch;
    lookup.mockImplementation(async (url, init) =>
      String(url).startsWith('/api/auctions/neighborhoods?state=RN&city=Natal')
        ? ({
            ok: false,
            status: 502,
            json: async () => ({ code: 'BACKEND_UNAVAILABLE' }),
          } as Response)
        : real(url, init),
    );

    await removeChip(user, 'Cidade: Parnamirim');

    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search?state=RN&city=Natal'));
  });

  it('says so when a list of options cannot be loaded', async () => {
    const lookup = vi.mocked(fetch);
    const real = lookup.getMockImplementation() as typeof fetch;
    lookup.mockImplementation(async (url, init) =>
      String(url).startsWith('/api/auctions/options/cities')
        ? ({
            ok: false,
            status: 502,
            json: async () => ({ code: 'BACKEND_UNAVAILABLE' }),
          } as Response)
        : real(url, init),
    );
    await open('/search?state=RN');

    expect(await screen.findByText(/Não foi possível carregar as opções/)).toBeVisible();
  });
});

describe('SearchView: the chips, the sort and the pages', () => {
  it('removes one filter from its chip and clears them all', async () => {
    const user = userEvent.setup();
    await open('/search?state=RN&occupancy=OCCUPIED');

    await removeChip(user, 'Ocupação: Ocupado');
    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search?state=RN'));

    await user.click(
      within(screen.getByRole('group', { name: 'Filtros aplicados' })).getByRole('button', {
        name: 'Limpar filtros',
      }),
    );
    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search'));
  });

  it('keeps the sort and the page size when the filters are cleared', async () => {
    const user = userEvent.setup();
    await open('/search?state=RN&sort=price_desc&pageSize=40');

    await user.click(within(panel()).getByRole('button', { name: 'Limpar filtros' }));

    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search?sort=price_desc&pageSize=40'));
  });

  it('changes the sort and starts from page 1', async () => {
    const user = userEvent.setup();
    searchReply = () => list(60, 2, 20);
    await open('/search?page=2');

    await user.selectOptions(screen.getByLabelText('Ordenar por'), 'discount_desc');

    await waitFor(() => expect(env.pushed).toEqual(['/search?sort=discount_desc']));
    expect(screen.getByLabelText('Ordenar por')).toHaveValue('discount_desc');
  });

  it('offers the four sorts by their wording', async () => {
    await open();
    const options = within(screen.getByLabelText('Ordenar por')).getAllByRole('option');

    expect(options.map((o) => o.textContent)).toEqual([
      'Data do leilão (mais próxima)',
      'Lance mínimo (menor primeiro)',
      'Lance mínimo (maior primeiro)',
      'Desconto (maior primeiro)',
    ]);
  });

  it('goes to another page and scrolls to the top, and changes the page size back to page 1', async () => {
    const user = userEvent.setup();
    searchReply = () => list(100, 1, 20);
    await open();

    await user.click(screen.getByRole('button', { name: 'Ir para a página 2' }));
    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search?page=2'));
    expect(window.scrollTo).toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText('Por página'), '40');
    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search?pageSize=40'));
    await waitFor(() => expect(lastSearch()).toContain('pageSize=40'));
  });

  it.each([
    [false, 'smooth'],
    [true, 'auto'],
  ])('scrolls to the top on a new page (reduced motion %s: %s)', async (reduced, behavior) => {
    const user = userEvent.setup();
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: reduced && query === '(prefers-reduced-motion: reduce)',
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
          addListener: () => undefined,
          removeListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
    searchReply = () => list(100, 1, 20);
    await open();

    await user.click(screen.getByRole('button', { name: 'Ir para a página 2' }));

    await waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior }));
  });

  it('steps back to the last page when the one asked for is past the end', async () => {
    searchReply = (params) =>
      params.get('page') === '9'
        ? { status: 200, body: { items: [], total: 45, page: 9, pageSize: 20 } }
        : list(45, 3, 20);
    env.store.url = '/search?page=9';
    render(<SearchView updatedAt={UPDATED_AT} />);

    await waitFor(() => expect(env.replaced).toEqual(['/search?page=3']));
  });
});

describe('SearchView: empty and error', () => {
  it('with filters applied and no match: says no property matches those filters, chips still removable', async () => {
    searchReply = () => ({ status: 200, body: { items: [], total: 0, page: 1, pageSize: 20 } });
    await open('/search?state=RN&minDiscount=60');

    expect(
      await screen.findByRole('heading', { name: 'Nenhum imóvel com esses filtros' }),
    ).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: '0 imóveis' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Remover filtro Desconto mínimo: 60%' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'Nenhum imóvel disponível agora' }),
    ).not.toBeInTheDocument();
  });

  it('with filters applied and no match: "Limpar filtros" goes back to the unfiltered search', async () => {
    const user = userEvent.setup();
    searchReply = () => ({ status: 200, body: { items: [], total: 0, page: 1, pageSize: 20 } });
    await open('/search?state=RN&minDiscount=60');
    await screen.findByRole('heading', { name: 'Nenhum imóvel com esses filtros' });

    await user.click(
      screen.getAllByRole('button', { name: 'Limpar filtros' }).at(-1) as HTMLElement,
    );

    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search'));
  });

  it('with no filter applied and an empty catalogue: says there is nothing to show yet', async () => {
    searchReply = () => ({ status: 200, body: { items: [], total: 0, page: 1, pageSize: 20 } });
    await open();

    expect(
      await screen.findByRole('heading', { name: 'Nenhum imóvel disponível agora' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'Nenhum imóvel com esses filtros' }),
    ).not.toBeInTheDocument();
  });

  it('announces a failed search, keeps the filters and asks again on "Tentar de novo"', async () => {
    const user = userEvent.setup();
    let fail = true;
    searchReply = () =>
      fail ? { status: 429, body: { code: 'TOO_MANY_REQUESTS', context: {} } } : list(2);
    env.store.url = '/search?state=RN';
    render(<SearchView updatedAt={UPDATED_AT} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Não foi possível carregar os imóveis');
    expect(alert).toHaveTextContent('Muitas solicitações em pouco tempo');
    expect(alert).toHaveTextContent('Seus filtros foram mantidos');
    expect(within(panel()).getByLabelText('Estado')).toHaveValue('RN');

    fail = false;
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await screen.findByRole('heading', { name: '2 imóveis' })).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not show a late answer for an older search', async () => {
    const user = userEvent.setup();
    const releases: Record<string, (reply: Reply) => void> = {};
    searchReply = (params) =>
      new Promise<Reply>((resolve) => (releases[params.get('state') ?? 'none'] = resolve));
    env.store.url = '/search';
    render(<SearchView updatedAt={UPDATED_AT} />);
    await waitFor(() => expect(releases.none).toBeDefined());

    await user.selectOptions(within(panel()).getByLabelText('Estado'), 'RN');
    await waitFor(() => expect(releases.RN).toBeDefined());
    await act(async () => (releases.RN as (reply: Reply) => void)(list(5)));
    await screen.findByRole('heading', { name: '5 imóveis' });
    await act(async () => (releases.none as (reply: Reply) => void)(list(99)));

    expect(screen.getByRole('heading', { name: '5 imóveis' })).toBeVisible();
  });
});

/** A bare click inside act(): no pointer events, no polling (TS-31, #278). */
const click = (element: Element) =>
  act(async () => {
    fireEvent.click(element);
  });

describe('SearchView: visitor and account', () => {
  it('hands the heart to the favourites for the card', async () => {
    const user = userEvent.setup();
    env.favorites.isFavorite = (code) => code === '9000000000011';
    await open();

    await user.click(
      screen.getAllByRole('button', { name: /Favoritar|Remover dos favoritos/ })[0] as HTMLElement,
    );

    expect(env.favorites.toggleFavorite).toHaveBeenCalledWith(
      expect.objectContaining({ code: '9000000000011' }),
    );
    expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1);
  });

  it('invites a visitor to create an account for "Salvar filtro", coming back to the same filters', async () => {
    const user = userEvent.setup();
    await open('/search?state=RN');

    await user.click(within(panel()).getByRole('button', { name: 'Salvar filtro' }));

    const dialog = await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' });
    expect(within(dialog).getByText(/salvar filtros e receber alertas/)).toBeVisible();
    expect(within(dialog).getByRole('link', { name: 'Entrar' })).toHaveAttribute(
      'href',
      '/login?next=%2Fsearch%3Fstate%3DRN',
    );
    expect(env.saved.saveFilter).not.toHaveBeenCalled();
  });

  it('saves every filter and the sort of a signed-in person, in the API shapes', async () => {
    const user = userEvent.setup();
    env.auth = { isAuthenticated: true };
    env.saved.isAuthenticated = true;
    await open(
      '/search?state=RN&city=Natal&neighborhood=Ponta+Negra&propertyType=Casa&modality=SFI_AUCTION&paymentMethods=FGTS&occupancy=UNOCCUPIED&minPrice=100000&maxPrice=300000.50&minDiscount=30&sort=price_asc',
    );

    await user.click(within(panel()).getByRole('button', { name: 'Salvar filtro' }));
    const dialog = await screen.findByRole('dialog', { name: 'Salvar filtro' });
    await user.type(within(dialog).getByLabelText('Nome do filtro'), '  Casas em Natal ');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(env.saved.saveFilter).toHaveBeenCalledTimes(1));
    expect(env.saved.saveFilter).toHaveBeenCalledWith('Casas em Natal', {
      state: 'RN',
      city: ['Natal'],
      neighborhood: ['Ponta Negra'],
      propertyType: ['Casa'],
      modality: ['SFI_AUCTION'],
      paymentMethods: ['FGTS'],
      occupancy: 'UNOCCUPIED',
      minPrice: '100000',
      maxPrice: '300000.50',
      minDiscount: '30.00',
      sort: 'price_asc',
    });
    expect(await screen.findByText('Filtro “Casas em Natal” salvo.')).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Salvar filtro' })).not.toBeInTheDocument(),
    );
  });

  it('says the filter was saved with alerts on when "Avisar sobre novidades deste filtro" was ticked (SPEC-008 5A)', async () => {
    const user = userEvent.setup();
    env.auth = { isAuthenticated: true };
    env.saved.isAuthenticated = true;
    env.saved.saveFilter.mockResolvedValue({ _id: 'f9', name: 'Casas em Natal' });
    env.saved.setFilterAlerts.mockResolvedValue({ _id: 'f9', alertsEnabled: true });
    await open('/search?state=RN');

    await user.click(within(panel()).getByRole('button', { name: 'Salvar filtro' }));
    const dialog = await screen.findByRole('dialog', { name: 'Salvar filtro' });
    await user.type(within(dialog).getByLabelText('Nome do filtro'), 'Casas em Natal');
    await user.click(
      within(dialog).getByRole('checkbox', { name: 'Avisar sobre novidades deste filtro' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    expect(
      await screen.findByText('Filtro “Casas em Natal” salvo. Alertas ligados.'),
    ).toBeVisible();
    expect(env.saved.setFilterAlerts).toHaveBeenCalledWith('f9', true);
  });

  it('shows the API reason in the dialog and keeps it open', async () => {
    const user = userEvent.setup();
    env.auth = { isAuthenticated: true };
    env.saved.isAuthenticated = true;
    env.saved.saveFilter.mockRejectedValue(new ApiError('EMAIL_VERIFICATION_REQUIRED', {}, 403));
    await open();

    await user.click(within(panel()).getByRole('button', { name: 'Salvar filtro' }));
    const dialog = await screen.findByRole('dialog', { name: 'Salvar filtro' });
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    expect(await within(dialog).findByText('Digite um nome para o filtro.')).toBeVisible();

    await user.type(within(dialog).getByLabelText('Nome do filtro'), 'Meu filtro');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    expect(await within(dialog).findByText(/confirm/i)).toBeVisible();
    expect(screen.getByRole('dialog', { name: 'Salvar filtro' })).toBeVisible();
  });

  const saved = (filters: SavedFilter['filters'], name = 'Meu filtro'): SavedFilter => ({
    _id: 'f1',
    name,
    filters,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  });

  /** Opens the picker and chooses a filter by its name. */
  async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(within(panel()).getByRole('button', { name: /Filtros salvos/ }));
    await user.click(await screen.findByRole('menuitemradio', { name: new RegExp(name) }));
  }
  const picker = () => within(panel()).getByRole('button', { name: /Filtros salvos/ });

  it('applies a saved filter through the URL rules, dropping a legacy value', async () => {
    const user = userEvent.setup();
    env.auth = { isAuthenticated: true };
    env.saved.isAuthenticated = true;
    env.saved.savedFilters = [
      saved({
        state: 'RN',
        city: ['Natal'],
        modality: ['SFI_AUCTION', 'AUCTION_LEGACY'],
        occupancy: 'SOMETIMES',
        minPrice: '100000.00',
        minDiscount: '45.00',
        paymentMethods: ['FGTS'],
        sort: 'price_desc',
      }),
    ];
    await open('/search?pageSize=40&sort=discount_desc&page=2');

    await choose(user, 'Meu filtro');

    await waitFor(() =>
      expect(env.pushed.at(-1)).toBe(
        '/search?state=RN&city=Natal&modality=SFI_AUCTION&paymentMethods=FGTS&minPrice=100000.00&sort=price_desc&pageSize=40',
      ),
    );
  });

  it('keeps the current sort when the saved filter has none', async () => {
    const user = userEvent.setup();
    env.auth = { isAuthenticated: true };
    env.saved.isAuthenticated = true;
    env.saved.savedFilters = [saved({ state: 'SP' })];
    await open('/search?sort=price_asc');

    await choose(user, 'Meu filtro');

    await waitFor(() => expect(env.pushed.at(-1)).toBe('/search?state=SP&sort=price_asc'));
  });

  // TS-31, #278: bare clicks inside act(), elements looked up once, no cards in the reply, timeout not
  // raised. The picker button and the FGTS checkbox must stay mounted across the clicks; a remount
  // would make this test fail.
  it('shows the placeholder once the filters are changed by hand, so choosing the filter again applies it', async () => {
    env.auth = { isAuthenticated: true };
    env.saved.isAuthenticated = true;
    env.saved.savedFilters = [saved({ state: 'SP' }, 'Casas em SP')];
    searchReply = () => ({ status: 200, body: { items: [], total: 0, page: 1, pageSize: 20 } });
    await open();
    const button = picker();
    const fgts = within(panel()).getByRole('checkbox', { name: 'FGTS' });
    const applyCasasEmSp = async () => {
      await click(button);
      await click(screen.getByRole('menuitemradio', { name: /Casas em SP/ }));
    };

    await applyCasasEmSp();
    expect(env.pushed.at(-1)).toBe('/search?state=SP');
    expect(button).toHaveTextContent('Casas em SP');

    await click(fgts);
    expect(env.pushed.at(-1)).toBe('/search?state=SP&paymentMethods=FGTS');
    expect(button).toHaveTextContent('Escolha um filtro salvo');

    await applyCasasEmSp();
    expect(env.pushed.at(-1)).toBe('/search?state=SP');
    expect(button).toHaveTextContent('Casas em SP');
  });

  it('only applies saved filters: no delete here, and a link to manage them (SPEC-007 P3-B)', async () => {
    const user = userEvent.setup();
    env.auth = { isAuthenticated: true };
    env.saved.isAuthenticated = true;
    env.saved.savedFilters = [saved({ state: 'SP' }, 'Casas em SP')];
    await open();

    await user.click(picker());

    expect(screen.queryByRole('button', { name: /Excluir/ })).not.toBeInTheDocument();
    expect(await screen.findByRole('menuitem', { name: 'Gerenciar filtros' })).toHaveAttribute(
      'href',
      '/saved-filters',
    );
  });

  describe('the notice that a saved filter was applied (frame s7, BR-007-10)', () => {
    const PONTA_NEGRA = saved(
      { state: 'RN', city: ['Natal'], neighborhood: ['Ponta Negra'] },
      'Ponta Negra casas',
    );

    it('says the saved neighborhood stays applied, and nothing widens, when it has no properties', async () => {
      const user = userEvent.setup();
      env.auth = { isAuthenticated: true };
      env.saved.isAuthenticated = true;
      env.saved.savedFilters = [PONTA_NEGRA];
      await open();
      searchReply = () => list(0);

      await choose(user, 'Ponta Negra casas');

      const notice = await screen.findByRole('status', { name: '' });
      expect(notice).toHaveTextContent('Filtro “Ponta Negra casas” aplicado');
      expect(notice).toHaveTextContent(
        'Mantivemos Ponta Negra como foi salvo. Hoje o bairro não tem imóveis ativos, então a busca não foi ampliada para Natal inteira.',
      );
      // the neighborhood is still in the search and its chip; the result is the empty state
      expect(env.pushed.at(-1)).toContain('neighborhood=Ponta+Negra');
      expect(
        screen.getByRole('button', { name: 'Remover filtro Bairro: Ponta Negra' }),
      ).toBeVisible();
      expect(
        await screen.findByRole('heading', { name: 'Nenhum imóvel com esses filtros' }),
      ).toBeVisible();
    });

    it('says the filters and the order were applied as saved when there are results', async () => {
      const user = userEvent.setup();
      env.auth = { isAuthenticated: true };
      env.saved.isAuthenticated = true;
      env.saved.savedFilters = [saved({ state: 'SP' }, 'Casas em SP')];
      await open();

      await choose(user, 'Casas em SP');

      const notice = await screen.findByRole('status', { name: '' });
      expect(notice).toHaveTextContent('Filtro “Casas em SP” aplicado');
      expect(notice).toHaveTextContent('Aplicamos os filtros e a ordem como foram salvos.');
    });

    it('says no active property matches, with no neighborhood to name, when the result is empty', async () => {
      const user = userEvent.setup();
      env.auth = { isAuthenticated: true };
      env.saved.isAuthenticated = true;
      env.saved.savedFilters = [saved({ state: 'SP' }, 'Casas em SP')];
      await open();
      searchReply = () => list(0);

      await choose(user, 'Casas em SP');

      expect(await screen.findByRole('status', { name: '' })).toHaveTextContent(
        'Mantivemos os filtros como foram salvos. Hoje nenhum imóvel ativo combina com eles, então a busca não foi ampliada.',
      );
    });

    it('goes away once the filters are no longer what the saved filter asks for', async () => {
      const user = userEvent.setup();
      env.auth = { isAuthenticated: true };
      env.saved.isAuthenticated = true;
      env.saved.savedFilters = [saved({ state: 'SP' }, 'Casas em SP')];
      await open();
      await choose(user, 'Casas em SP');
      expect(await screen.findByText('Filtro “Casas em SP” aplicado')).toBeVisible();

      await user.click(within(panel()).getByRole('checkbox', { name: 'FGTS' }));

      await waitFor(() =>
        expect(screen.queryByText('Filtro “Casas em SP” aplicado')).not.toBeInTheDocument(),
      );
    });
  });
});

describe('SearchView: the account changes while the page is open (SC-02)', () => {
  const FILTER: SavedFilter = {
    _id: 'f1',
    name: 'Casas em SP',
    filters: { state: 'SP' },
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };

  function signInAs(accountKey: string | null) {
    env.auth = { isAuthenticated: accountKey !== null };
    env.saved = {
      ...env.saved,
      savedFilters: [],
      isAuthenticated: accountKey !== null,
      accountKey,
    };
  }

  const changes: [string, (string | null)[]][] = [
    ['another account takes over', ['b']],
    ['a sign-out and another sign-in', [null, 'b']],
  ];

  it.each(changes)('drops the "Filtro salvo" confirmation when %s', async (_name, next) => {
    const user = userEvent.setup();
    signInAs('a');
    env.saved.saveFilter.mockResolvedValue({ _id: 'f9', name: 'Casas em Natal' });
    const view = await open('/search?state=RN');
    await user.click(within(panel()).getByRole('button', { name: 'Salvar filtro' }));
    const dialog = await screen.findByRole('dialog', { name: 'Salvar filtro' });
    await user.type(within(dialog).getByLabelText('Nome do filtro'), 'Casas em Natal');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Filtro “Casas em Natal” salvo.')).toBeVisible();

    for (const accountKey of next) {
      signInAs(accountKey);
      view.rerender(<SearchView updatedAt={UPDATED_AT} />);
      expect(screen.queryByText('Filtro “Casas em Natal” salvo.')).not.toBeInTheDocument();
    }
  });

  it.each(changes)('drops the applied saved filter notice when %s', async (_name, next) => {
    const user = userEvent.setup();
    signInAs('a');
    env.saved.savedFilters = [FILTER];
    const view = await open();
    await user.click(within(panel()).getByRole('button', { name: /Filtros salvos/ }));
    await user.click(await screen.findByRole('menuitemradio', { name: /Casas em SP/ }));
    expect(await screen.findByText('Filtro “Casas em SP” aplicado')).toBeVisible();

    for (const accountKey of next) {
      signInAs(accountKey);
      view.rerender(<SearchView updatedAt={UPDATED_AT} />);
      expect(screen.queryByText('Filtro “Casas em SP” aplicado')).not.toBeInTheDocument();
    }
  });

  it('closes the open saved filters menu when another account takes over', async () => {
    const user = userEvent.setup();
    signInAs('a');
    env.saved.savedFilters = [FILTER];
    const view = await open();
    await user.click(within(panel()).getByRole('button', { name: /Filtros salvos/ }));
    expect(await screen.findByRole('menuitemradio', { name: /Casas em SP/ })).toBeVisible();

    signInAs('b');
    env.saved.savedFilters = [{ ...FILTER, _id: 'b1', name: 'Casas em RN' }];
    view.rerender(<SearchView updatedAt={UPDATED_AT} />);

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});

// TS-31, #243: the count waits COUNT_DELAY_MS after a change. That was a real wait in every test of
// the group, then a fake clock that still followed the real one (shouldAdvanceTime): how long a
// step took on a loaded runner decided when a count was asked, and each draft change (a render of
// the whole page, through user-event) cost up to a second there, so the longest test ran out of
// time on CI. Now the page opens on the real clock and, from the dialog on, the clock moves only
// when the test moves it: settle() by the delay, flush() to let a pending reply land. Changes are
// bare clicks, and nothing waits by polling: user-event and findBy/waitFor end on a setTimeout(0)
// that a clock which does not move never runs. The timeout is not raised.
describe('SearchView: the phone dialog works on a draft', () => {
  const settle = () => act(() => vi.advanceTimersByTimeAsync(COUNT_DELAY_MS));
  // a pending reply lands (the fake clock's async tick runs every pending promise first)
  const flush = () => act(() => vi.advanceTimersByTimeAsync(0));

  /** The page on the real clock; the dialog, and the count it asks for, on a fake one. */
  async function openDialog(url?: string) {
    await open(url);
    vi.useFakeTimers();
    await click(screen.getByRole('button', { name: /^Filtros/ }));
    return within(screen.getByRole('dialog', { name: 'Filtros' }));
  }

  afterEach(() => vi.useRealTimers());

  it('counts what the draft would find, and applies it only on "Ver N imóveis"', async () => {
    searchReply = (params) =>
      params.get('pageSize') === '1'
        ? { status: 200, body: { items: [], total: 12, page: 1, pageSize: 1 } }
        : list(348);
    const dialog = await openDialog();
    await click(dialog.getByLabelText('FGTS'));
    await settle();

    const apply = dialog.getByRole('button', { name: 'Ver 12 imóveis' });
    expect(apply).toBeVisible();
    expect(env.pushed).toEqual([]);
    expect(
      searchCalls().some((u) => u.includes('pageSize=1') && u.includes('paymentMethods=FGTS')),
    ).toBe(true);

    await click(apply);

    expect(env.pushed).toEqual(['/search?paymentMethods=FGTS']);
  });

  it('writes no history entry when "Ver imóveis" applies what is already applied', async () => {
    const dialog = await openDialog('/search?state=RN');
    await click(dialog.getByRole('button', { name: /^Ver (\d+ )?imóve/ }));
    await act(() => vi.runAllTimersAsync()); // the dialog's exit transition runs out

    expect(screen.queryByRole('dialog', { name: 'Filtros' })).toBeNull();
    expect(env.pushed).toEqual([]);
  });

  it('applies a typed price without leaving the field', async () => {
    searchReply = (params) =>
      params.get('pageSize') === '1'
        ? { status: 200, body: { items: [], total: 3, page: 1, pageSize: 1 } }
        : list(348);
    const dialog = await openDialog();
    // the price arrives in one change, as a paste would: the dialog counts on every change
    await act(async () => {
      fireEvent.change(dialog.getByLabelText('Até'), { target: { value: '90000' } });
    });
    await settle();
    await click(dialog.getByRole('button', { name: 'Ver 3 imóveis' }));

    expect(env.pushed).toEqual(['/search?maxPrice=90000.00']);
  });

  it('says "Ver imóveis" without a number when the count cannot be had', async () => {
    searchReply = (params) =>
      params.get('pageSize') === '1'
        ? { status: 502, body: { code: 'BACKEND_UNAVAILABLE', context: {} } }
        : list(348);
    const dialog = await openDialog();
    await click(dialog.getByLabelText('FGTS'));
    await settle();

    expect(dialog.getByRole('button', { name: 'Ver imóveis' })).toBeVisible();
    expect(searchCalls().filter((u) => u.includes('paymentMethods=FGTS'))).toHaveLength(1);
  });

  // the draft is not the URL: only the count of the draft now shown may label the button, and a
  // reply that arrives after the draft moved on is dropped
  it('never labels the button with a late reply for an older draft', async () => {
    let answerFgts: (reply: Reply) => void = () => {};
    const fgtsReply = new Promise<Reply>((resolve) => {
      answerFgts = resolve;
    });
    searchReply = (params) => {
      if (params.get('pageSize') !== '1') return list(348);
      if (params.get('paymentMethods') === 'FGTS') return fgtsReply; // the reply that arrives late
      return { status: 200, body: { items: [], total: 348, page: 1, pageSize: 1 } };
    };
    const dialog = await openDialog();
    await settle();
    // the dialog's one apply button: from here its name is read, not looked up again (a role
    // query checks every element of the page for visibility, on every call); a late "Ver 12
    // imóveis" would be this button's name
    const apply = dialog.getByRole('button', { name: 'Ver 348 imóveis' });
    expect(apply).toBeVisible();
    const fgts = dialog.getByLabelText('FGTS');
    await click(fgts);
    await settle();
    // the FGTS count is still pending: the 348 of the draft before it is not this draft's count
    expect(apply).toHaveAccessibleName('Ver imóveis');
    await click(fgts); // back to the draft of the open: its count (348) is still the one held
    answerFgts({ status: 200, body: { items: [], total: 12, page: 1, pageSize: 1 } });
    await flush();

    expect(apply).toHaveAccessibleName('Ver 348 imóveis');

    // FGTS on again: its count is pending and the late reply is not it, though the draft is the same
    await click(fgts);
    await flush();

    expect(apply).toHaveAccessibleName('Ver imóveis');

    await settle(); // its own count arrives

    expect(apply).toHaveAccessibleName('Ver 12 imóveis');
  });

  it('asks for one count when the draft changes several times within the delay', async () => {
    searchReply = (params) =>
      params.get('pageSize') === '1'
        ? { status: 200, body: { items: [], total: 12, page: 1, pageSize: 1 } }
        : list(348);
    const dialog = await openDialog();
    await settle(); // the count of the draft as the dialog opened is done, so it is not in the way
    const countsBefore = searchCalls().filter((u) => u.includes('pageSize=1')).length;
    const fgts = dialog.getByLabelText('FGTS');
    // three changes with no time between them: the clock does not move until settle()
    await click(fgts);
    await click(fgts);
    await click(fgts);
    await settle();

    expect(dialog.getByRole('button', { name: 'Ver 12 imóveis' })).toBeVisible();
    const counts = searchCalls()
      .filter((u) => u.includes('pageSize=1'))
      .slice(countsBefore);
    expect(counts).toHaveLength(1);
    expect(counts[0]).toContain('paymentMethods=FGTS');
  });
});

// axe walks the whole search page (cards, filter panel, dialogs) in jsdom: 5 to 6 s on a CI runner,
// past the 5 s default. The time is given to the checks; nothing they assert is relaxed (TS-19).
describe('SearchView: accessibility (TS-19)', { timeout: 30_000 }, () => {
  it.each(['light', 'dark'] as const)('has no violations with results (%s)', async (scheme) => {
    const { container } = await open('/search?state=RN&city=Natal&occupancy=UNOCCUPIED', scheme);

    expect(await axe(container)).toHaveNoViolations();
  });

  it.each(['light', 'dark'] as const)('has no violations while loading (%s)', async (scheme) => {
    searchReply = () => new Promise<Reply>(() => undefined);
    env.store.url = '/search?state=RN';
    const { container } = render(<SearchView updatedAt={UPDATED_AT} />, { scheme });
    await screen.findByRole('status', { name: 'Carregando imóveis' });

    expect(await axe(container)).toHaveNoViolations();
  });

  it.each(['light', 'dark'] as const)('has no violations when empty (%s)', async (scheme) => {
    searchReply = () => ({ status: 200, body: { items: [], total: 0, page: 1, pageSize: 20 } });
    env.store.url = '/search?state=RN';
    const { container } = render(<SearchView updatedAt={UPDATED_AT} />, { scheme });
    await screen.findByRole('heading', { name: 'Nenhum imóvel com esses filtros' });

    expect(await axe(container)).toHaveNoViolations();
  });

  it.each(['light', 'dark'] as const)('has no violations on error (%s)', async (scheme) => {
    searchReply = () => ({ status: 500, body: { code: 'INTERNAL_ERROR', context: {} } });
    env.store.url = '/search?state=RN';
    const { container } = render(<SearchView updatedAt={UPDATED_AT} />, { scheme });
    await screen.findByRole('alert');

    expect(await axe(container)).toHaveNoViolations();
  });

  it.each(['light', 'dark'] as const)(
    'has no violations in the phone dialog (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      await open('/search?state=RN', scheme);
      await user.click(screen.getByRole('button', { name: /Filtros, 1 aplicado/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Filtros' });

      expect(await axe(dialog)).toHaveNoViolations();
    },
  );

  it.each(['light', 'dark'] as const)(
    'has no violations with the account prompt (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      await open('/search', scheme);
      await user.click(within(panel()).getByRole('button', { name: 'Salvar filtro' }));
      const dialog = await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' });

      expect(await axe(dialog)).toHaveNoViolations();
    },
  );
});
