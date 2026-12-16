import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { axe, renderWithProviders as render } from '@/test/render';
import {
  PREFERENCES,
  answer as preferencesAnswer,
  json,
  withEvent,
} from './notifications/notifications-test-support';
import SavedFiltersView from './SavedFiltersView';

// SPEC-007 BR-007-11 (frames s9 to s16): the page that lists, renames and deletes saved filters.
const env = vi.hoisted(() => ({
  saved: {
    savedFilters: [] as unknown[],
    loading: false,
    loadFailed: false,
    isAuthenticated: true,
    accountKey: 'a',
    limit: null as number | null,
    renameFilter: vi.fn(),
    deleteFilter: vi.fn<(id: string) => Promise<boolean>>(),
    setFilterAlerts: vi.fn(),
    refreshFilters: vi.fn(async () => {}),
  },
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/app/contexts/SavedFiltersContext', () => ({
  useSavedFilters: () => env.saved,
}));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const filter = (id: string, name: string, filters: SavedFilter['filters'] = {}): SavedFilter => ({
  _id: id,
  name,
  filters,
  createdAt: '2026-11-18T12:00:00.000Z',
  updatedAt: '2026-11-18T12:00:00.000Z',
});
const FOUR = [
  filter('f1', 'natal casas', { state: 'RN', city: ['Natal'], propertyType: ['Casa'] }),
  filter('f2', 'Ponta Negra casas', { state: 'RN', city: ['Natal'] }),
  filter('f3', 'Parnamirim até R$ 150 mil', { state: 'RN', maxPrice: '150000.00' }),
  filter('f4', 'Apartamentos FGTS', { paymentMethods: ['FGTS'], sort: 'discount_desc' }),
];

const fetchMock = vi.fn();
const PREFERENCES_PATH = '/api/notifications/preferences';
const preferenceReads = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).startsWith(PREFERENCES_PATH)).length;

beforeEach(() => {
  env.saved = {
    savedFilters: FOUR,
    loading: false,
    loadFailed: false,
    isAuthenticated: true,
    accountKey: 'a',
    limit: null,
    renameFilter: vi.fn(),
    deleteFilter: vi.fn(async () => true),
    setFilterAlerts: vi.fn(),
    refreshFilters: vi.fn(async () => {}),
  };
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('SavedFiltersView', () => {
  it.each(['light', 'dark'] as const)(
    'lists each filter with its actions under the one h1, and passes axe (%s)',
    async (scheme) => {
      const { container } = render(<SavedFiltersView />, { scheme });

      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 1, name: 'Filtros salvos' })).toBeVisible();
      const rows = within(screen.getByRole('list', { name: 'Seus filtros salvos' })).getAllByRole(
        'listitem',
      );
      expect(rows).toHaveLength(4);
      expect(within(rows[1] as HTMLElement).getByRole('heading', { level: 2 })).toHaveTextContent(
        'Ponta Negra casas',
      );
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('counts the filters, and against the limit only once the API has said it', () => {
    const view = render(<SavedFiltersView />);
    expect(screen.getByText('4 filtros salvos.')).toBeVisible();
    view.unmount();

    env.saved.limit = 10;
    render(<SavedFiltersView />);
    expect(screen.getByText('4 de 10 filtros salvos.')).toBeVisible();
  });

  it('says "1 filtro salvo."', () => {
    env.saved.savedFilters = [FOUR[0]];
    render(<SavedFiltersView />);

    expect(screen.getByText('1 filtro salvo.')).toBeVisible();
  });

  it('renames through the dialog and shows the new name (s10)', async () => {
    const user = userEvent.setup();
    env.saved.renameFilter.mockResolvedValue({ ...FOUR[0], name: 'Natal casas' });
    render(<SavedFiltersView />);

    await user.click(screen.getByRole('button', { name: 'Renomear: natal casas' }));
    const dialog = screen.getByRole('dialog', { name: 'Renomear filtro' });
    expect(within(dialog).getByLabelText('Nome do filtro')).toHaveValue('natal casas');
    await user.clear(within(dialog).getByLabelText('Nome do filtro'));
    await user.type(within(dialog).getByLabelText('Nome do filtro'), 'Natal casas');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nome' }));

    await waitFor(() => expect(env.saved.renameFilter).toHaveBeenCalledWith('f1', 'Natal casas'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Renomear filtro' })).not.toBeInTheDocument(),
    );
  });

  it('asks before deleting, with the safe action first (s12), and says it was deleted (s13)', async () => {
    const user = userEvent.setup();
    render(<SavedFiltersView />);

    await user.click(screen.getByRole('button', { name: 'Excluir: natal casas' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Excluir o filtro “natal casas”?',
    });
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    expect(env.saved.deleteFilter).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Excluir filtro' }));

    await waitFor(() => expect(env.saved.deleteFilter).toHaveBeenCalledWith('f1'));
    expect(await screen.findByText('Filtro “natal casas” excluído.')).toBeVisible();
  });

  /** The mock deletes like the context does: the list loses the filter before the answer. */
  const deletesFromList = () =>
    env.saved.deleteFilter.mockImplementation(async (id: string) => {
      env.saved.savedFilters = (env.saved.savedFilters as SavedFilter[]).filter(
        (f) => f._id !== id,
      );
      return true;
    });
  async function deleteRow(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(screen.getByRole('button', { name: `Excluir: ${name}` }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Excluir filtro' }));
  }

  it('after a delete, moves focus to the next row heading (DS-21)', async () => {
    const user = userEvent.setup();
    deletesFromList();
    render(<SavedFiltersView />);

    await deleteRow(user, 'Ponta Negra casas');

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 2, name: 'Parnamirim até R$ 150 mil' }),
      ).toHaveFocus(),
    );
  });

  it('after deleting the last row, moves focus to the previous row heading', async () => {
    const user = userEvent.setup();
    deletesFromList();
    render(<SavedFiltersView />);

    await deleteRow(user, 'Apartamentos FGTS');

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 2, name: 'Parnamirim até R$ 150 mil' }),
      ).toHaveFocus(),
    );
  });

  it('after deleting the only filter, moves focus to the page h1', async () => {
    const user = userEvent.setup();
    deletesFromList();
    env.saved.savedFilters = [FOUR[0]];
    render(<SavedFiltersView />);

    await deleteRow(user, 'natal casas');

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: 'Filtros salvos' })).toHaveFocus(),
    );
  });

  it('after a rename, focus is back on that row\'s "Renomear" button', async () => {
    const user = userEvent.setup();
    env.saved.renameFilter.mockResolvedValue({ ...FOUR[1], name: 'Outro nome' });
    render(<SavedFiltersView />);

    await user.click(screen.getByRole('button', { name: 'Renomear: Ponta Negra casas' }));
    const dialog = screen.getByRole('dialog', { name: 'Renomear filtro' });
    await user.type(within(dialog).getByLabelText('Nome do filtro'), 'x');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nome' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Renomear filtro' })).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Renomear: Ponta Negra casas' })).toHaveFocus(),
    );
  });

  it('keeps the filter and says so inside the dialog when the delete fails', async () => {
    const user = userEvent.setup();
    env.saved.deleteFilter.mockResolvedValue(false);
    render(<SavedFiltersView />);

    await user.click(screen.getByRole('button', { name: 'Excluir: natal casas' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Excluir filtro' }));

    expect(
      await within(dialog).findByText('Não foi possível excluir o filtro. Tente de novo.'),
    ).toBeVisible();
    expect(screen.queryByText('Filtro “natal casas” excluído.')).not.toBeInTheDocument();
  });

  it('cancelling the delete asks nothing', async () => {
    const user = userEvent.setup();
    render(<SavedFiltersView />);

    await user.click(screen.getByRole('button', { name: 'Excluir: natal casas' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }),
    );

    expect(env.saved.deleteFilter).not.toHaveBeenCalled();
  });

  it.each(['light', 'dark'] as const)(
    'with no filter saved, invites to the search, still one h1 (s14, %s)',
    async (scheme) => {
      env.saved.savedFilters = [];
      const { container } = render(<SavedFiltersView />, { scheme });

      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByText('Você ainda não salvou nenhum filtro.')).toBeVisible();
      expect(
        screen.getByRole('heading', { level: 2, name: 'Você ainda não salvou nenhum filtro' }),
      ).toBeVisible();
      expect(screen.getByRole('link', { name: 'Buscar imóveis' })).toHaveAttribute(
        'href',
        '/search',
      );
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('while loading, shows skeleton rows that are announced, still one h1 (s15)', async () => {
    env.saved.loading = true;
    env.saved.savedFilters = [];
    const { container } = render(<SavedFiltersView />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('status', { name: 'Carregando filtros salvos' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('when the list cannot be read, says so and tries again (s16), still one h1', async () => {
    const user = userEvent.setup();
    env.saved.loadFailed = true;
    env.saved.savedFilters = [];
    const { container } = render(<SavedFiltersView />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Não foi possível carregar seus filtros salvos',
    );
    expect(await axe(container)).toHaveNoViolations();
    await act(async () => {
      await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    });
    expect(env.saved.refreshFilters).toHaveBeenCalledTimes(1);
  });

  it('shows nothing for someone who is not signed in', () => {
    env.saved.isAuthenticated = false;
    const { container } = render(<SavedFiltersView />);

    expect(container).toBeEmptyDOMElement();
  });

  describe('when another account takes over with the page open (SC-02)', () => {
    const takeOver = (view: ReturnType<typeof render>, savedFilters = [filter('b1', 'Casas')]) => {
      env.saved.accountKey = 'b';
      env.saved.savedFilters = savedFilters;
      view.rerender(<SavedFiltersView />);
    };

    it('drops the confirmation of the previous account', async () => {
      const user = userEvent.setup();
      deletesFromList();
      const view = render(<SavedFiltersView />);
      await deleteRow(user, 'natal casas');
      expect(await screen.findByText('Filtro “natal casas” excluído.')).toBeVisible();

      takeOver(view);

      expect(screen.queryByText('Filtro “natal casas” excluído.')).not.toBeInTheDocument();
    });

    it.each([
      ['Renomear: natal casas', 'dialog'],
      ['Excluir: natal casas', 'alertdialog'],
    ])('closes the dialog opened by "%s"', async (button, role) => {
      const user = userEvent.setup();
      const view = render(<SavedFiltersView />);
      await user.click(screen.getByRole('button', { name: button }));
      expect(await screen.findByRole(role)).toBeVisible();

      takeOver(view);

      expect(screen.queryByRole(role)).not.toBeInTheDocument();
    });

    it('reads the e-mail preference again instead of keeping the previous one', async () => {
      const alertsOn = [{ ...filter('b1', 'Casas'), alertsEnabled: true }];
      env.saved.savedFilters = [{ ...FOUR[0], alertsEnabled: true }];
      fetchMock.mockResolvedValueOnce(
        preferencesAnswer(withEvent(PREFERENCES, 'SAVED_FILTER_NEW_PROPERTIES', false)),
      );
      fetchMock.mockResolvedValueOnce(preferencesAnswer(PREFERENCES));
      const view = render(<SavedFiltersView />);
      expect(await screen.findByText(/nenhum e-mail é enviado/)).toBeVisible();

      takeOver(view, alertsOn);

      expect(screen.queryByText(/nenhum e-mail é enviado/)).not.toBeInTheDocument();
      await waitFor(() => expect(preferenceReads()).toBe(2));
    });
  });

  // SPEC-008 BR-008-14 (frame "Filtros salvos"): the alert switch of each row
  describe('alerts', () => {
    const withAlerts = (filters: SavedFilter[], ...ids: string[]) =>
      filters.map((f) =>
        ids.includes(f._id)
          ? { ...f, alertsEnabled: true, alertsEnabledAt: '2026-12-11T01:30:00.000Z' }
          : f,
      );
    const WARNING = 'Você desligou este aviso nas preferências, então nenhum e-mail é enviado.';

    it('says "Alertas ligados em ..." once a row is turned on', async () => {
      const user = userEvent.setup();
      env.saved.setFilterAlerts.mockResolvedValueOnce({ ...FOUR[0], alertsEnabled: true });
      render(<SavedFiltersView />);

      await user.click(screen.getByRole('switch', { name: 'Avisar sobre novidades: natal casas' }));
      expect(await screen.findByText('Alertas ligados em “natal casas”')).toBeVisible();
      expect(env.saved.setFilterAlerts).toHaveBeenCalledWith('f1', true);
    });

    it('announces turning them off in the same polite status region', async () => {
      const user = userEvent.setup();
      env.saved.savedFilters = withAlerts(FOUR, 'f2');
      env.saved.setFilterAlerts.mockResolvedValueOnce({ ...FOUR[1], alertsEnabled: false });
      fetchMock.mockResolvedValue(preferencesAnswer(PREFERENCES));
      render(<SavedFiltersView />);

      await user.click(
        screen.getByRole('switch', { name: 'Avisar sobre novidades: Ponta Negra casas' }),
      );

      const toast = await screen.findByText('Alertas desligados em “Ponta Negra casas”');
      expect(toast.closest('[role="status"]')).not.toBeNull();
    });

    it('does not read the preferences while no filter has alerts on', () => {
      render(<SavedFiltersView />);

      expect(preferenceReads()).toBe(0);
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });

    it('reads the preferences once for the whole list, and warns in every row with alerts on when the e-mail notice is off (6A)', async () => {
      env.saved.savedFilters = withAlerts(FOUR, 'f1', 'f2', 'f4');
      fetchMock.mockResolvedValue(
        preferencesAnswer(withEvent(PREFERENCES, 'SAVED_FILTER_NEW_PROPERTIES', false)),
      );
      render(<SavedFiltersView />);

      expect(await screen.findAllByText(WARNING)).toHaveLength(3);
      expect(screen.getAllByRole('link', { name: 'Abrir notificações' })).toHaveLength(3);
      // the row with alerts off has no warning
      const off = screen.getByRole('article', { name: 'Parnamirim até R$ 150 mil' });
      expect(within(off).queryByText(WARNING)).not.toBeInTheDocument();
      expect(preferenceReads()).toBe(1);
    });

    it('shows no warning while the e-mail notice is on', async () => {
      env.saved.savedFilters = withAlerts(FOUR, 'f1');
      fetchMock.mockResolvedValue(preferencesAnswer(PREFERENCES));
      render(<SavedFiltersView />);

      await waitFor(() => expect(preferenceReads()).toBe(1));
      await waitFor(() => expect(fetchMock).toHaveReturnedTimes(1));
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });

    it.each([
      ['the load fails', () => json({ code: 'INTERNAL_ERROR', context: {} }, 500)],
      ['the answer has no shape', () => json({ unexpected: true })],
      ['the API does not list the notice', () => preferencesAnswer([])],
      [
        'the notice is locked, not a choice of the account',
        () =>
          preferencesAnswer(
            PREFERENCES.map((item) =>
              item.eventType === 'SAVED_FILTER_NEW_PROPERTIES'
                ? {
                    ...item,
                    locked: true,
                    channels: [{ channel: 'EMAIL' as const, enabled: false }],
                  }
                : item,
            ),
          ),
      ],
    ])('shows no warning, and keeps the list, when %s', async (_name, response) => {
      env.saved.savedFilters = withAlerts(FOUR, 'f1');
      fetchMock.mockImplementation(async () => response());
      render(<SavedFiltersView />);

      await waitFor(() => expect(preferenceReads()).toBe(1));
      await waitFor(() => expect(fetchMock).toHaveReturnedTimes(1));
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
      expect(screen.getAllByRole('article')).toHaveLength(4);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('reads the preferences when the first alert is turned on, and not again for the next one', async () => {
      fetchMock.mockResolvedValue(
        preferencesAnswer(withEvent(PREFERENCES, 'SAVED_FILTER_NEW_PROPERTIES', false)),
      );
      const view = render(<SavedFiltersView />);
      expect(preferenceReads()).toBe(0);

      env.saved.savedFilters = withAlerts(FOUR, 'f1');
      view.rerender(<SavedFiltersView />);
      expect(await screen.findAllByText(WARNING)).toHaveLength(1);

      env.saved.savedFilters = withAlerts(FOUR, 'f1', 'f3');
      view.rerender(<SavedFiltersView />);
      expect(await screen.findAllByText(WARNING)).toHaveLength(2);

      // the last alert goes off and one comes on again: what was read is still what is known
      env.saved.savedFilters = FOUR;
      view.rerender(<SavedFiltersView />);
      env.saved.savedFilters = withAlerts(FOUR, 'f2');
      view.rerender(<SavedFiltersView />);
      expect(await screen.findAllByText(WARNING)).toHaveLength(1);
      expect(preferenceReads()).toBe(1);
    });

    it('says in the delete dialog that deleting a filter also ends its alerts (BR-008-14)', async () => {
      const user = userEvent.setup();
      env.saved.savedFilters = withAlerts(FOUR, 'f1');
      fetchMock.mockResolvedValue(preferencesAnswer(PREFERENCES));
      render(<SavedFiltersView />);

      await user.click(screen.getByRole('button', { name: 'Excluir: natal casas' }));

      expect(await screen.findByRole('alertdialog')).toHaveTextContent(
        'O filtro deixa de existir, e os alertas dele, se houver, também terminam. Seus favoritos e lembretes não mudam. Não dá para desfazer.',
      );
    });
  });
});
