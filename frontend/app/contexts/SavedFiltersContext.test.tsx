import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SavedFiltersProvider, useSavedFilters } from './SavedFiltersContext';

// #42: saved filters follow who is signed in. A load that answers after the account changed
// (signed out, or another user) never reaches the screen. Auth has no port to fake (TS-03).
const env = vi.hoisted(() => ({
  auth: { user: null as { _id: string } | null, loading: true },
  listeners: new Set<() => void>(),
}));

vi.mock('./AuthContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    env.listeners.add(listener);
    return () => env.listeners.delete(listener);
  };
  return { useAuth: () => useSyncExternalStore(subscribe, () => env.auth) };
});
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

function setAuth(id: string | null) {
  act(() => {
    env.auth = { user: id ? { _id: id } : null, loading: false };
    env.listeners.forEach((listener) => listener());
  });
}

interface Pending {
  url: string;
  resolve: (body: unknown) => void;
}
let pending: Pending[] = [];

const filter = (name: string) => ({
  _id: name,
  name,
  filters: {},
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
});
const page = (...names: string[]) => ({
  items: names.map(filter),
  total: names.length,
  page: 1,
  pageSize: 100,
});

function Probe() {
  const { savedFilters, loading } = useSavedFilters();
  return (
    <p>
      {loading ? 'carregando' : 'pronto'}: {savedFilters.map((f) => f.name).join(',') || 'nenhum'}
    </p>
  );
}

async function answer(index: number, body: unknown) {
  await act(async () => {
    pending[index]?.resolve(body);
  });
}

beforeEach(() => {
  env.auth = { user: null, loading: true };
  env.listeners.clear();
  pending = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string) =>
        new Promise((resolve) => {
          pending.push({
            url,
            resolve: (body) => resolve({ ok: true, status: 200, json: async () => body }),
          });
        }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SavedFiltersProvider: the account it loads for (#42)', () => {
  const renderProvider = () =>
    render(
      <SavedFiltersProvider>
        <Probe />
      </SavedFiltersProvider>,
    );

  it("never shows a previous account's filters: A answers late, after nobody and then B signed in", async () => {
    renderProvider();
    setAuth('user-a');
    expect(pending).toHaveLength(1);
    setAuth(null);
    await answer(0, page('A'));
    expect(screen.queryByText(/A$/)).not.toBeInTheDocument();
    expect(screen.getByText('pronto: nenhum')).toBeInTheDocument();

    setAuth('user-b');
    expect(pending).toHaveLength(2);
    // B's load is still running: it is loading, and A's filter is nowhere
    expect(screen.getByText('carregando: nenhum')).toBeInTheDocument();
    await answer(1, page('B'));
    expect(screen.getByText('pronto: B')).toBeInTheDocument();
  });

  it("ignores A's late answer when B is already loading, whichever answers first", async () => {
    renderProvider();
    setAuth('user-a');
    setAuth('user-b');
    expect(pending).toHaveLength(2);

    await answer(1, page('B'));
    await answer(0, page('A'));
    expect(screen.getByText('pronto: B')).toBeInTheDocument();
  });
});
