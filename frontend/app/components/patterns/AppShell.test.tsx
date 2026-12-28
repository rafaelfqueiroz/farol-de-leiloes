import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from '@mui/material';
import { axe as runAxe, renderWithProviders } from '@/test/render';
import ShellBanner from './ShellBanner';
import RequireAuthentication from '@/app/components/RequireAuthentication';
import AppShell, { MAIN_CONTENT_ID, RAIL_PINNED_STORAGE_KEY } from './AppShell';

// Next's router and the app's contexts have no port to fake (TS-03); these mocks stand in for
// them. The theme and the pt-BR catalogue are the real ones (TS-19).
const env = vi.hoisted(() => ({
  pathname: '/search',
  search: '',
  push: vi.fn(),
  auth: {} as Record<string, unknown>,
  // a tiny store, so a change of auth (sign-out) re-renders like the real context does
  listeners: new Set<() => void>(),
  setAuth(next: Record<string, unknown>) {
    this.auth = next;
    this.listeners.forEach((listener) => listener());
  },
  favorites: { favoriteCodes: [] as string[], loading: false },
  reminders: { reminders: [] as { state: string }[], loading: false },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => env.pathname,
  useSearchParams: () => new URLSearchParams(env.search),
  useRouter: () => ({ push: env.push }),
}));

// a plain anchor: jsdom cannot navigate, and the shell only needs the href and the click
vi.mock('next/link', async () => {
  const { createElement, forwardRef } = await import('react');
  type AnchorProps = React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };
  const MockLink = forwardRef<HTMLAnchorElement, AnchorProps>(function MockLink(
    { onClick, ...props },
    ref,
  ) {
    return createElement('a', {
      ...props,
      ref,
      onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
        event.preventDefault();
        onClick?.(event);
      },
    });
  });
  return { default: MockLink };
});

vi.mock('@/app/contexts/AuthContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    env.listeners.add(listener);
    return () => env.listeners.delete(listener);
  };
  return { useAuth: () => useSyncExternalStore(subscribe, () => env.auth) };
});
vi.mock('@/app/contexts/FavoritesContext', () => ({ useFavorites: () => env.favorites }));
vi.mock('@/app/contexts/RemindersContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/contexts/RemindersContext')>()),
  useReminders: () => env.reminders,
}));

const logout = vi.fn(async () => signOut());

// A test that times out leaves its axe run going, and axe refuses a second one meanwhile ("Axe is
// already running"): the afterEach below waits for it, so one slow test fails only itself.
let lastAxeRun: Promise<unknown> = Promise.resolve();
const axe: typeof runAxe = (...args) => {
  const run = runAxe(...args);
  lastAxeRun = run.catch(() => undefined);
  return run;
};

// TS-27: obviously fake people. `isAdmin` is the SPEC-002 capability.
function signIn(isAdmin = false, personas: string[] = ['searcher']) {
  env.setAuth({
    user: { _id: 'user-1', name: 'Ana Teste', email: 'ana@exemplo.test', isAdmin, personas },
    loading: false,
    isAuthenticated: true,
    isAdmin,
    personas,
    logout,
  });
}

function signOut() {
  env.setAuth({
    user: null,
    loading: false,
    isAuthenticated: false,
    isAdmin: false,
    logout,
  });
}

function setCounts({
  favorites = 0,
  reminders = 0,
  loading = false,
}: {
  favorites?: number;
  reminders?: number;
  loading?: boolean;
}) {
  env.favorites = { favoriteCodes: Array.from({ length: favorites }, (_, i) => `F${i}`), loading };
  env.reminders = {
    // BR-007-17: scheduled and sending ones are upcoming; sent, failed and cancelled are not
    reminders: [
      ...Array.from({ length: reminders }, (_, i) => ({
        state: i % 2 === 0 ? 'SCHEDULED' : 'SENDING',
      })),
      { state: 'SENT' },
      { state: 'FAILED' },
      { state: 'CANCELLED' },
    ],
    loading,
  };
}

// Breakpoints (tokens): md 900, lg 1200. useMediaQuery reads matchMedia.
const originalMatchMedia = window.matchMedia;
function setViewport(width: number) {
  window.matchMedia = (query: string) => {
    const min = /min-width:\s*([\d.]+)px/.exec(query);
    const max = /max-width:\s*([\d.]+)px/.exec(query);
    const matches =
      (min !== null || max !== null) &&
      (min === null || width >= Number(min[1])) &&
      (max === null || width <= Number(max[1]));
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    } as MediaQueryList;
  };
}

const DESKTOP = 1280;
const RAIL = 1000;
const PHONE = 360;

function renderShell(scheme: 'light' | 'dark' = 'light') {
  return renderWithProviders(
    <AppShell>
      <h1>Conteúdo da página</h1>
    </AppShell>,
    { scheme },
  );
}

const mainNav = () => screen.getByRole('navigation', { name: 'Principal' });
const groupLabels = (scope: HTMLElement) =>
  within(scope)
    .queryAllByText(/^(Busca|Acompanhamento|Escritório|Conta|Administração)$/)
    .map((element) => element.textContent);
// for items with no count: their text is their name
const linkNames = (scope: HTMLElement) =>
  within(scope)
    .getAllByRole('link')
    .map((link) => link.textContent);
// by its own exact text: the hidden name ("Favoritos, 24") holds the number too, and never matches
const expectPill = (link: HTMLElement, pill: string) =>
  expect(within(link).getByText(pill)).toHaveAttribute('aria-hidden', 'true');

beforeEach(() => {
  env.pathname = '/search';
  env.search = '';
  env.push.mockReset();
  env.listeners.clear();
  logout.mockClear();
  setCounts({});
  // every destination a member of no office can have: the admin capability
  signIn(true);
  window.localStorage.clear();
});

afterEach(async () => {
  await lastAxeRun; // first: the run still needs the viewport and the canvas
  window.matchMedia = originalMatchMedia;
  vi.restoreAllMocks();
});

describe('AppShell — accessibility (TS-19, DS-22)', () => {
  it.each(['light', 'dark'] as const)(
    'passes axe with the desktop sidebar (%s)',
    async (scheme) => {
      setViewport(DESKTOP);
      setCounts({ favorites: 24, reminders: 3 });
      const { container } = renderShell(scheme);

      expect(mainNav()).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it.each(['light', 'dark'] as const)('passes axe with the md–lg rail (%s)', async (scheme) => {
    setViewport(RAIL);
    setCounts({ favorites: 24, reminders: 3 });
    const { container } = renderShell(scheme);

    expect(screen.getByRole('button', { name: 'Expandir menu' })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it.each(['light', 'dark'] as const)(
    'passes axe with the phone drawer open (%s)',
    async (scheme) => {
      setViewport(PHONE);
      const user = userEvent.setup();
      renderShell(scheme);

      await user.click(screen.getByRole('button', { name: 'Abrir menu' }));
      expect(await screen.findByRole('dialog', { name: 'Menu' })).toBeInTheDocument();
      expect(await axe(document.body)).toHaveNoViolations();
    },
  );

  it.each([
    ['light', DESKTOP],
    ['dark', DESKTOP],
    ['light', PHONE],
    ['dark', PHONE],
  ] as const)('passes axe in guest mode (%s, %ipx)', async (scheme, width) => {
    setViewport(width);
    signOut();
    const { container } = renderShell(scheme);

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('AppShell — frame', () => {
  it('starts with the skip link and puts the page in the one <main>', async () => {
    setViewport(DESKTOP);
    const user = userEvent.setup();
    renderShell();

    await user.tab();
    const skip = screen.getByRole('link', { name: 'Pular para o conteúdo' });
    expect(skip).toHaveFocus();
    expect(skip).toHaveAttribute('href', `#${MAIN_CONTENT_ID}`);
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', MAIN_CONTENT_ID);
    expect(within(main).getByRole('heading', { name: 'Conteúdo da página' })).toBeInTheDocument();
  });

  it('SPEC-010 BR-010-02: ends the content with the legal footer, after the <main>, for a guest too', () => {
    setViewport(DESKTOP);
    renderShell();

    const main = screen.getByRole('main');
    const footer = screen.getByRole('contentinfo');
    expect(main.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(main).not.toContainElement(footer);
    expect(within(footer).getByRole('link', { name: 'Termos de uso' })).toHaveAttribute(
      'href',
      '/termos',
    );
  });

  it('links the logo home, with mark and lockup both in the markup (no swap after mount)', () => {
    setViewport(DESKTOP);
    renderShell();

    // a theme-breakpoint display shows one of them in the browser (not measurable in jsdom)
    const links = screen.getAllByRole('link', { name: 'Farol dos Leilões, início', hidden: true });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute('href', '/');
  });

  it('opens the theme control from the top bar', async () => {
    setViewport(DESKTOP);
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole('button', { name: 'Tema' }));
    const group = await screen.findByRole('group', { name: 'Tema' });
    for (const name of ['Claro', 'Escuro', 'Sistema']) {
      expect(within(group).getByRole('button', { name })).toBeInTheDocument();
    }
  });
});

describe('AppShell — banner slot (frame 5)', () => {
  const withBanner = (scheme: 'light' | 'dark' = 'light') =>
    renderWithProviders(
      <AppShell banner={<div role="status">Aviso do banner</div>}>
        <h1>Conteúdo da página</h1>
      </AppShell>,
      { scheme },
    );

  it.each([
    ['desktop', DESKTOP],
    ['rail', RAIL],
    ['phone', PHONE],
  ])('puts the banner between the top bar and the page, outside <main> (%s)', (_name, width) => {
    setViewport(width);
    withBanner();

    const banner = screen.getByRole('status');
    const main = screen.getByRole('main');
    expect(main).not.toContainElement(banner);
    // document order: top bar, banner, page
    expect(
      screen.getByRole('banner').compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(banner.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the sidebar and its navigation when the banner shows', () => {
    setViewport(DESKTOP);
    withBanner();

    expect(mainNav()).toBeInTheDocument();
  });

  it('shows it to nobody who is not signed in, nor while auth loads', () => {
    setViewport(DESKTOP);
    signOut();
    const guest = withBanner();
    expect(screen.queryByText('Aviso do banner')).not.toBeInTheDocument();
    guest.unmount();

    env.setAuth({ user: null, loading: true, isAuthenticated: false, logout });
    withBanner();
    expect(screen.queryByText('Aviso do banner')).not.toBeInTheDocument();
  });

  it.each(['light', 'dark'] as const)('passes axe with the real banner (%s)', async (scheme) => {
    setViewport(DESKTOP);
    const { container } = renderWithProviders(
      <AppShell
        banner={
          <ShellBanner severity="warning" action={<Button color="inherit">Reenviar link</Button>}>
            Confirme seu e-mail para usar favoritos, filtros, lembretes e a calculadora.
          </ShellBanner>
        }
      >
        <h1>Conteúdo da página</h1>
      </AppShell>,
      { scheme },
    );

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});

const ACCOUNT_LINKS = [
  'Buscar imóveis',
  'Favoritos',
  'Filtros salvos',
  'Lembretes',
  'Perfil',
  'Assinatura',
  'Notificações',
  'Privacidade',
  'Suporte',
];

describe('AppShell — navigation by who is signed in', () => {
  // DESIGN.md §6; a visitor's (no navigation at all) is in "AppShell — guest"
  it.each([
    [
      'a signed-in account',
      false,
      ['searcher'],
      ['Busca', 'Acompanhamento', 'Conta'],
      ACCOUNT_LINKS,
    ],
    [
      'an office member',
      false,
      ['searcher', 'advisor'],
      ['Busca', 'Acompanhamento', 'Escritório', 'Conta'],
      [...ACCOUNT_LINKS.slice(0, 4), 'Plano do escritório', ...ACCOUNT_LINKS.slice(4)],
    ],
    // SPEC-002 BR-002-23: the capability adds Administração and nothing else
    [
      'an admin',
      true,
      ['searcher'],
      ['Busca', 'Acompanhamento', 'Conta', 'Administração'],
      [...ACCOUNT_LINKS, 'Contas', 'Solicitações de suporte', 'Cupons', 'Importações'],
    ],
  ])(
    'shows %s its groups and destinations in the fixed order',
    (_, isAdmin, personas, groups, links) => {
      setViewport(DESKTOP);
      signIn(isAdmin, personas);
      renderShell();

      const nav = mainNav();
      expect(groupLabels(nav)).toEqual(groups);
      expect(linkNames(nav)).toEqual(links);
    },
  );

  it('SPEC-012: an office member sees Escritório with "Plano do escritório" current on /office/plan, and Assinatura opens it', () => {
    setViewport(DESKTOP);
    env.pathname = '/office/plan';
    signIn(false, ['searcher', 'advisor']);
    renderShell();

    const nav = mainNav();
    expect(groupLabels(nav)).toEqual(['Busca', 'Acompanhamento', 'Escritório', 'Conta']);
    const current = within(nav).getByRole('link', { name: 'Plano do escritório' });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current).toHaveAttribute('href', '/office/plan');
    expect(within(nav).getByRole('link', { name: 'Assinatura' })).toHaveAttribute(
      'href',
      '/office/plan',
    );
  });

  it('SPEC-012: everyone else keeps Assinatura on the catalogue', () => {
    setViewport(DESKTOP);
    signIn();
    renderShell();

    expect(within(mainNav()).getByRole('link', { name: 'Assinatura' })).toHaveAttribute(
      'href',
      '/plans',
    );
    expect(within(mainNav()).queryByRole('link', { name: 'Plano do escritório' })).toBeNull();
  });

  it('shows any signed-in account the reminders shortcut in the top bar (#251: no plan tier)', () => {
    setViewport(DESKTOP);
    signIn();
    renderShell();

    expect(
      within(screen.getByRole('banner')).getByRole('link', { name: /^Lembretes/ }),
    ).toHaveAttribute('href', '/reminders');
  });

  it.each([
    ['/search', '', 'Buscar imóveis'],
    ['/favorites', '', 'Favoritos'],
    ['/saved-filters', '', 'Filtros salvos'],
    ['/admin/coupons/novo', '', 'Cupons'],
    ['/auction/1444419920935', '', 'Buscar imóveis'],
    ['/plans', '', 'Assinatura'],
  ])('marks the current item for %s?%s', (pathname, search, current) => {
    setViewport(DESKTOP);
    env.pathname = pathname;
    env.search = search;
    renderShell();

    const links = within(mainNav()).getAllByRole('link');
    const marked = links.filter((link) => link.getAttribute('aria-current') === 'page');
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveTextContent(current);
  });
});

describe('AppShell — counts', () => {
  it('shows no pill while the counts load', () => {
    setViewport(DESKTOP);
    setCounts({ favorites: 5, reminders: 2, loading: true });
    renderShell();

    const favorites = within(mainNav()).getByRole('link', { name: 'Favoritos' });
    expect(favorites).toHaveTextContent(/^Favoritos$/);
    expect(within(mainNav()).getByRole('link', { name: 'Lembretes' })).toHaveTextContent(
      /^Lembretes$/,
    );
  });

  it('shows neutral pills, with 99+ above 99, and names the count', () => {
    setViewport(DESKTOP);
    setCounts({ favorites: 24, reminders: 150 });
    renderShell();

    const nav = mainNav();
    expectPill(within(nav).getByRole('link', { name: 'Favoritos, 24' }), '24');
    expectPill(within(nav).getByRole('link', { name: 'Lembretes, 150 próximos' }), '99+');
  });

  it('shows no pill for zero (also what a failed load leaves)', () => {
    setViewport(DESKTOP);
    setCounts({ favorites: 0, reminders: 0 });
    renderShell();

    expect(within(mainNav()).getByRole('link', { name: 'Favoritos' })).toHaveTextContent(
      /^Favoritos$/,
    );
  });
});

// WCAG 2.5.3 (label in name, BR-003-14, #262): a counted item's name must contain what it shows.
// axe draws on a canvas to tell icon fonts from text, and jsdom has none: without this stand-in
// (every character is ordinary text) the rule errors into "incomplete" and passes without looking.
function giveAxeACanvas() {
  const pixels = { data: new Uint8ClampedArray([0, 0, 0, 255]) };
  const context = {
    canvas: document.createElement('canvas'),
    measureText: (text: string) => ({ width: 30 * text.length }),
    fillText: () => undefined,
    clearRect: () => undefined,
    getImageData: () => pixels,
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as ReturnType<HTMLCanvasElement['getContext']>,
  );
}

describe('AppShell — the name of a counted item (#262)', () => {
  beforeEach(giveAxeACanvas);

  // above 99 the pill reads "99+" while the name keeps the exact count
  const SHOWN = [
    ['Favoritos, 2', 'Favoritos', '2'],
    ['Lembretes, 150 próximos', 'Lembretes', '99+'],
  ] as const;

  async function expectCountedItems({ labelled }: { labelled: boolean }) {
    const nav = mainNav();
    for (const [name, label, pill] of SHOWN) {
      const link = within(nav).getByRole('link', { name });
      expectPill(link, pill);
      // the rail shows icons only
      if (labelled) expect(within(link).getByText(label)).toBeInTheDocument();
      // named by its content: in the drawer axe finds nothing on screen (jsdom has no layout), so
      // this is what holds there; the favourites journey runs axe on the drawer in a browser
      expect(link).not.toHaveAttribute('aria-label');
    }
    // this rule, on the menu only: every other rule runs over each whole layout further up
    const result = await axe(nav, {
      runOnly: { type: 'rule', values: ['label-content-name-mismatch'] },
    });
    expect(result).toHaveNoViolations();
    expect(result.incomplete).toEqual([]);
  }

  it.each([
    ['sidebar', 'light', DESKTOP],
    ['sidebar', 'dark', DESKTOP],
    ['rail', 'light', RAIL],
    ['rail', 'dark', RAIL],
  ] as const)('contains the text it shows, in the %s (%s)', async (_, scheme, width) => {
    setViewport(width);
    setCounts({ favorites: 2, reminders: 150 });
    renderShell(scheme);

    await expectCountedItems({ labelled: width === DESKTOP });
  });

  it.each(['light', 'dark'] as const)(
    'contains the text it shows, in the phone drawer (%s)',
    async (scheme) => {
      setViewport(PHONE);
      setCounts({ favorites: 2, reminders: 150 });
      const user = userEvent.setup();
      renderShell(scheme);

      await user.click(screen.getByRole('button', { name: 'Abrir menu' }));
      await screen.findByRole('dialog', { name: 'Menu' });
      await expectCountedItems({ labelled: true });
    },
  );

  it('keeps the count in a rail item name while its tooltip is open', async () => {
    setViewport(RAIL);
    setCounts({ favorites: 2 });
    const user = userEvent.setup();
    renderShell();

    const favorites = within(mainNav()).getByRole('link', { name: 'Favoritos, 2' });
    await user.hover(favorites);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Favoritos');
    expect(favorites).toHaveAccessibleName('Favoritos, 2');
  });

  it('names an uncounted rail item by its label', () => {
    setViewport(RAIL);
    renderShell();

    expect(within(mainNav()).getByRole('link', { name: 'Favoritos' })).toBeInTheDocument();
  });
});

describe('AppShell — rail (md–lg)', () => {
  it('shows icons named by hidden text, with no group labels, and a tooltip on hover', async () => {
    setViewport(RAIL);
    setCounts({ favorites: 3 });
    const user = userEvent.setup();
    renderShell();

    const nav = mainNav();
    expect(groupLabels(nav)).toEqual([]);
    const favorites = within(nav).getByRole('link', { name: 'Favoritos, 3' });
    expect(within(nav).getByRole('link', { name: 'Buscar imóveis' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await user.hover(favorites);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Favoritos');
  });

  it('pins the full sidebar open, persists the choice and collapses again', async () => {
    setViewport(RAIL);
    const user = userEvent.setup();
    const { unmount } = renderShell();

    // the label carries the state: no aria-pressed on a button whose name changes
    const expand = screen.getByRole('button', { name: 'Expandir menu' });
    expect(expand).not.toHaveAttribute('aria-pressed');
    await user.click(expand);

    const collapse = screen.getByRole('button', { name: 'Recolher menu' });
    expect(collapse).not.toHaveAttribute('aria-pressed');
    expect(groupLabels(mainNav())).toEqual(['Busca', 'Acompanhamento', 'Conta', 'Administração']);
    expect(window.localStorage.getItem(RAIL_PINNED_STORAGE_KEY)).toBe('true');

    unmount();
    renderShell();
    expect(await screen.findByRole('button', { name: 'Recolher menu' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Recolher menu' }));
    expect(screen.getByRole('button', { name: 'Expandir menu' })).toBeInTheDocument();
    expect(window.localStorage.getItem(RAIL_PINNED_STORAGE_KEY)).toBe('false');
  });

  it('still pins when storage throws', async () => {
    setViewport(RAIL);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole('button', { name: 'Expandir menu' }));
    expect(screen.getByRole('button', { name: 'Recolher menu' })).toBeInTheDocument();
  });

  it('has no pin control from lg: the sidebar is always open', () => {
    setViewport(DESKTOP);
    renderShell();

    expect(screen.queryByRole('button', { name: 'Expandir menu' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recolher menu' })).not.toBeInTheDocument();
  });
});

describe('AppShell — phone drawer', () => {
  it('opens the same list, focuses "Fechar menu", closes on Esc and returns focus', async () => {
    setViewport(PHONE);
    const user = userEvent.setup();
    renderShell();

    expect(screen.queryByRole('navigation', { name: 'Principal' })).not.toBeInTheDocument();
    const menuButton = screen.getByRole('button', { name: 'Abrir menu' });
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    expect(menuButton).toHaveAttribute('aria-controls', 'app-shell-drawer');

    await user.click(menuButton);
    const dialog = await screen.findByRole('dialog', { name: 'Menu' });
    expect(dialog).toHaveAttribute('id', 'app-shell-drawer');
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Fechar menu' })).toHaveFocus(),
    );
    const nav = within(dialog).getByRole('navigation', { name: 'Principal' });
    expect(groupLabels(nav)).toEqual(['Busca', 'Acompanhamento', 'Conta', 'Administração']);

    // focus stays inside: Shift+Tab from the first control wraps within the drawer
    await user.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(menuButton).toHaveFocus();
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes when a destination is chosen', async () => {
    setViewport(PHONE);
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole('button', { name: 'Abrir menu' }));
    const dialog = await screen.findByRole('dialog', { name: 'Menu' });
    await user.click(within(dialog).getByRole('link', { name: 'Perfil' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows a signed-in account Favoritos and Lembretes and the reminders shortcut in the drawer', async () => {
    setViewport(PHONE);
    signIn();
    const user = userEvent.setup();
    renderShell();

    expect(screen.getByRole('link', { name: /^Lembretes/ })).toHaveAttribute('href', '/reminders');
    await user.click(screen.getByRole('button', { name: 'Abrir menu' }));
    const dialog = await screen.findByRole('dialog', { name: 'Menu' });
    expect(linkNames(within(dialog).getByRole('navigation'))).toEqual([
      'Buscar imóveis',
      'Favoritos',
      'Filtros salvos',
      'Lembretes',
      'Perfil',
      'Assinatura',
      'Notificações',
      'Privacidade',
      'Suporte',
    ]);
  });
});

describe('AppShell — account menu', () => {
  // SPEC-012 BR-012-06: a plan belongs to an office, so the menu names no plan for a person
  it('shows name and email and no plan label, then Perfil, Assinatura and Sair', async () => {
    setViewport(DESKTOP);
    signIn();
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole('button', { name: 'AT, conta de Ana Teste' }));
    const menu = await screen.findByRole('menu', { name: 'Conta de Ana Teste' });
    // the header holds the two and nothing else
    expect(screen.getByText('ana@exemplo.test').parentElement?.textContent).toBe(
      'Ana Testeana@exemplo.test',
    );
    expect(screen.queryByText(/^Plano (Gratuito|Standard|Premium)$/)).not.toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Perfil', 'Assinatura', 'Sair']);

    await user.click(within(menu).getByRole('menuitem', { name: 'Sair' }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/'));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('signs out to / without racing the guard to /login', async () => {
    setViewport(DESKTOP);
    const user = userEvent.setup();
    renderWithProviders(
      <AppShell>
        <RequireAuthentication>
          <h1>Página protegida</h1>
        </RequireAuthentication>
      </AppShell>,
    );

    await user.click(screen.getByRole('button', { name: 'AT, conta de Ana Teste' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sair' }));

    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/'));
    // the page unmounted before the user was cleared, so the guard never redirected
    expect(env.push.mock.calls).toEqual([['/']]);
    expect(screen.queryByRole('heading', { name: 'Página protegida' })).not.toBeInTheDocument();
  });
});

describe('AppShell — guest', () => {
  it.each([DESKTOP, PHONE])('shows logo, theme and Entrar with no navigation (%ipx)', (width) => {
    setViewport(width);
    signOut();
    renderShell();

    expect(screen.queryByRole('navigation', { name: 'Principal' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Abrir menu' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tema' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('main')).toHaveTextContent('Conteúdo da página');
  });

  it('shows neither navigation nor Entrar while auth is loading', () => {
    setViewport(DESKTOP);
    env.setAuth({ ...env.auth, user: null, isAuthenticated: false, loading: true });
    renderShell();

    expect(screen.queryByRole('navigation', { name: 'Principal' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Entrar' })).not.toBeInTheDocument();
  });
});

// SPEC-003 BR-003-03 (#3, approved frame DS-30): the platform notice is in the content column of
// every shell page, inside <main>, so the skip link does not jump over it.
describe('AppShell — the platform notice slot', () => {
  const renderWithNotice = () =>
    renderWithProviders(
      <AppShell
        banner={<div data-testid="account-banner" />}
        notice={<div data-testid="platform-notice" />}
      >
        <h1>Conteúdo da página</h1>
      </AppShell>,
    );
  const expectNoticeFirstInMain = () => {
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', MAIN_CONTENT_ID);
    expect(main.firstElementChild).toBe(screen.getByTestId('platform-notice'));
  };

  it.each([DESKTOP, PHONE])('is the first thing in <main> for a member (%i px)', (width) => {
    setViewport(width);
    renderWithNotice();

    expectNoticeFirstInMain();
    // the account banner stays outside, before it
    expect(screen.getByRole('main')).not.toContainElement(screen.getByTestId('account-banner'));
  });

  it('is shown to a guest', () => {
    signOut();
    setViewport(PHONE);
    renderWithNotice();

    expectNoticeFirstInMain();
  });

  it('is shown while the session is still being checked', () => {
    env.setAuth({ user: null, loading: true, isAuthenticated: false, logout });
    renderWithNotice();

    expectNoticeFirstInMain();
  });
});
