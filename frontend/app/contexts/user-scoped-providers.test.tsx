import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FavoritesProvider, useFavorites } from './FavoritesContext';
import { RemindersProvider, useReminders } from './RemindersContext';

// #42: favourites and reminders follow who is signed in — fetched once auth resolves to a user
// (SC-02: the session cookie cannot be read, so nothing loads before that), reloaded on a change
// of user, cleared on sign-out — and a late response for a previous user never overwrites the
// current data. Auth and the router have no port to fake (TS-03).
const env = vi.hoisted(() => ({
  auth: { user: null as { _id: string } | null, loading: true },
  listeners: new Set<() => void>(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./AuthContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    env.listeners.add(listener);
    return () => env.listeners.delete(listener);
  };
  return { useAuth: () => useSyncExternalStore(subscribe, () => env.auth) };
});

function setAuth(next: typeof env.auth) {
  act(() => {
    env.auth = next;
    env.listeners.forEach((listener) => listener());
  });
}

const resolvedAs = (id: string | null) => ({ user: id ? { _id: id } : null, loading: false });

interface Pending {
  url: string;
  method: string;
  resolve: (body: unknown) => void;
}
let pending: Pending[] = [];

function FavoritesProbe() {
  const { favoriteCodes, loading } = useFavorites();
  return <p>{loading ? 'carregando' : `itens ${favoriteCodes.length}`}</p>;
}

function RemindersProbe() {
  const { reminders, loading } = useReminders();
  return <p>{loading ? 'carregando' : `itens ${reminders.length}`}</p>;
}

// AR-35: favourites load their codes (GET /favorites/codes); reminders load every page of the
// paginated list. `body` builds each provider's answer for a given number of items.
type Body = (count: number) => unknown;
const codesBody: Body = (count) => ({ codes: Array.from({ length: count }, (_, i) => String(i)) });
const pageBody: Body = (count) => ({
  items: Array.from({ length: count }, (_, i) => ({ _id: `r${i}` })),
  total: count,
  page: 1,
  pageSize: 100,
});

const paged = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 100 });

const providers: [
  string,
  string,
  Body,
  (props: { children: ReactNode }) => ReactNode,
  () => ReactNode,
][] = [
  ['FavoritesProvider', '/api/favorites/codes', codesBody, FavoritesProvider, FavoritesProbe],
  ['RemindersProvider', '/api/reminders', pageBody, RemindersProvider, RemindersProbe],
];

beforeEach(() => {
  env.auth = { user: null, loading: true };
  env.listeners.clear();
  pending = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string, init?: RequestInit) =>
        new Promise((resolve) => {
          pending.push({
            url,
            method: init?.method ?? 'GET',
            resolve: (body) => resolve({ ok: true, status: 200, json: async () => body }),
          });
        }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function answerWith(index: number, body: unknown) {
  await act(async () => {
    pending[index]?.resolve(body);
  });
}

// the answer to the load of the provider under test (see `providers`)
let bodyFor: Body = pageBody;

async function answer(index: number, count: number) {
  await answerWith(index, bodyFor(count));
}

// A signs in with a request in flight, signs out, B signs in and loads `bBody`.
async function switchAccountTo(bBody: unknown, bLoadIndex: number) {
  setAuth(resolvedAs(null));
  setAuth(resolvedAs('user-b'));
  expect(pending[bLoadIndex]?.method).toBe('GET');
  await answerWith(bLoadIndex, bBody);
}

describe.each(providers)('%s', (_name, url, body, Provider, Probe) => {
  beforeEach(() => {
    bodyFor = body;
  });

  const renderProvider = () =>
    render(
      <Provider>
        <Probe />
      </Provider>,
    );

  it('waits for auth, then fetches once for the user, and not again for that same user', async () => {
    renderProvider();
    expect(pending).toHaveLength(0);

    setAuth(resolvedAs('user-a'));
    expect(pending).toHaveLength(1);
    expect(pending[0]?.url).toContain(url);
    await answer(0, 1);
    expect(screen.getByText('itens 1')).toBeInTheDocument();

    setAuth(resolvedAs('user-a'));
    expect(pending).toHaveLength(1);
  });

  it('fetches again when the user changes', async () => {
    renderProvider();
    setAuth(resolvedAs('user-a'));
    await answer(0, 1);

    setAuth(resolvedAs('user-b'));
    expect(pending).toHaveLength(2);
    await answer(1, 2);
    expect(screen.getByText('itens 2')).toBeInTheDocument();
  });

  it('clears on sign-out', async () => {
    renderProvider();
    setAuth(resolvedAs('user-a'));
    await answer(0, 3);

    setAuth(resolvedAs(null));
    expect(screen.getByText('itens 0')).toBeInTheDocument();
    expect(pending).toHaveLength(1);
  });

  it('does not fetch when nobody is signed in', () => {
    renderProvider();
    setAuth(resolvedAs(null));

    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText('itens 0')).toBeInTheDocument();
  });

  it('ignores a late response for the previous user', async () => {
    renderProvider();
    setAuth(resolvedAs('user-a'));
    setAuth(resolvedAs('user-b'));
    expect(pending).toHaveLength(2);

    await answer(1, 2);
    await answer(0, 5);
    expect(screen.getByText('itens 2')).toBeInTheDocument();
  });

  it('ignores a response that arrives after sign-out', async () => {
    renderProvider();
    setAuth(resolvedAs('user-a'));
    setAuth(resolvedAs(null));

    await answer(0, 4);
    expect(screen.getByText('itens 0')).toBeInTheDocument();
  });
});

// #42: a mutation started by A must not touch B's state after A signs out and B signs in.
describe('mutations across an account change', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function FavoritesActions() {
    const { favoriteCodes, toggleFavorite, removeFavorite } = useFavorites();
    return (
      <>
        <p>{`itens ${favoriteCodes.length}`}</p>
        <button type="button" onClick={() => toggleFavorite({ code: 'X' } as never)}>
          Favoritar
        </button>
        <button type="button" onClick={() => removeFavorite('0')}>
          Remover
        </button>
      </>
    );
  }

  function RemindersActions() {
    const { reminders, createReminder, updateReminder, deleteReminder } = useReminders();
    return (
      <>
        <p>{`itens ${reminders.length} ${reminders.map((r) => r.description ?? '-').join(',')}`}</p>
        <button
          type="button"
          onClick={() =>
            createReminder({ auctionCode: 'a', roundLabel: '1º Leilão', leadMinutes: 1440 })
          }
        >
          Criar
        </button>
        <button type="button" onClick={() => updateReminder('r0', { description: 'de A' })}>
          Editar
        </button>
        <button type="button" onClick={() => deleteReminder('r0')}>
          Apagar
        </button>
      </>
    );
  }

  it("drops A's favourite add once B is signed in", async () => {
    const user = userEvent.setup();
    render(
      <FavoritesProvider>
        <FavoritesActions />
      </FavoritesProvider>,
    );
    setAuth(resolvedAs('user-a'));
    await answerWith(0, { codes: [] });

    await user.click(screen.getByRole('button', { name: 'Favoritar' }));
    expect(pending[1]?.method).toBe('POST');
    // AR-34: the API refuses any field but `code`
    expect(vi.mocked(fetch).mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ code: 'X' }));
    await switchAccountTo({ codes: [] }, 2);

    await answerWith(1, { code: 'X' });
    expect(screen.getByText('itens 0')).toBeInTheDocument();
  });

  it("drops A's favourite removal once B is signed in", async () => {
    const user = userEvent.setup();
    render(
      <FavoritesProvider>
        <FavoritesActions />
      </FavoritesProvider>,
    );
    setAuth(resolvedAs('user-a'));
    await answerWith(0, { codes: ['0'] });

    await user.click(screen.getByRole('button', { name: 'Remover' }));
    expect(pending[1]?.method).toBe('DELETE');
    // B happens to have the same property saved
    await switchAccountTo({ codes: ['0'] }, 2);

    await answerWith(1, {});
    expect(screen.getByText('itens 1')).toBeInTheDocument();
  });

  it.each([
    ['Criar', 'POST', { _id: 'r9', description: 'de A' }],
    ['Editar', 'PATCH', { _id: 'r0', description: 'de A' }],
    ['Apagar', 'DELETE', {}],
  ])("drops A's reminder %s once B is signed in", async (button, method, response) => {
    const user = userEvent.setup();
    render(
      <RemindersProvider>
        <RemindersActions />
      </RemindersProvider>,
    );
    setAuth(resolvedAs('user-a'));
    await answerWith(0, paged([{ _id: 'r0', description: 'de A' }]));

    await user.click(screen.getByRole('button', { name: button }));
    expect(pending[1]?.method).toBe(method);
    // B's own reminder happens to share the id
    await switchAccountTo(paged([{ _id: 'r0', description: 'de B' }]), 2);

    await answerWith(1, response);
    expect(screen.getByText('itens 1 de B')).toBeInTheDocument();
  });

  it('still applies a mutation when the account did not change', async () => {
    const user = userEvent.setup();
    render(
      <FavoritesProvider>
        <FavoritesActions />
      </FavoritesProvider>,
    );
    setAuth(resolvedAs('user-a'));
    await answerWith(0, { codes: [] });

    await user.click(screen.getByRole('button', { name: 'Favoritar' }));
    await answerWith(1, { code: 'X' });
    expect(screen.getByText('itens 1')).toBeInTheDocument();
  });
});

// SC-02: the pages key what they hold by the account the data belongs to
describe('the account key', () => {
  function FavoritesAccount() {
    return <p>{`conta ${useFavorites().accountKey}`}</p>;
  }

  function RemindersAccount() {
    return <p>{`conta ${useReminders().accountKey}`}</p>;
  }

  it.each([
    ['FavoritesProvider', FavoritesProvider, FavoritesAccount],
    ['RemindersProvider', RemindersProvider, RemindersAccount],
  ])('%s says which account is signed in, and none', (_name, Provider, Account) => {
    render(
      <Provider>
        <Account />
      </Provider>,
    );

    for (const id of ['user-a', 'user-b', null]) {
      setAuth(resolvedAs(id));
      expect(screen.getByText(`conta ${id}`)).toBeInTheDocument();
    }
  });
});
