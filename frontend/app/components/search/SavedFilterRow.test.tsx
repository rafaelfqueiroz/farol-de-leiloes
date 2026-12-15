import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { ApiError } from '@/lib/api-error';
import { axe, renderWithProviders as render } from '@/test/render';
import SavedFilterRow from './SavedFilterRow';

const env = vi.hoisted(() => ({ setFilterAlerts: vi.fn() }));
vi.mock('@/app/contexts/SavedFiltersContext', () => ({
  useSavedFilters: () => ({ setFilterAlerts: env.setFilterAlerts }),
}));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// SPEC-007 BR-007-10..12 (frame s9): name, the values, the order and the day it was saved, and the
// three actions.
const FILTER: SavedFilter = {
  _id: 'f1',
  name: 'Ponta Negra casas',
  filters: {
    state: 'RN',
    city: ['Natal'],
    neighborhood: ['Ponta Negra'],
    propertyType: ['Casa'],
    sort: 'price_asc',
  },
  // 22:30 in Brasília on 02/11/2026 is already 03/11 in UTC: the day shown is Brasília's (DS-26, DS-29)
  createdAt: '2026-11-03T01:30:00.000Z',
  updatedAt: '2026-11-20T12:00:00.000Z',
};

beforeEach(() => {
  env.setFilterAlerts = vi.fn();
});

// SPEC-008 BR-008-14 (frame "Filtros salvos", choice 4A): the alert switch under the row
const ALERTS_ON_AT = '2026-12-11T01:30:00.000Z'; // 22:30 on 10/12 in Brasília
const ON: SavedFilter = { ...FILTER, alertsEnabled: true, alertsEnabledAt: ALERTS_ON_AT };
const SWITCH = 'Avisar sobre novidades: Ponta Negra casas';

const alertsToggle = () => screen.getByRole('switch', { name: SWITCH });
function rowWith(filter: SavedFilter, extra: { emailNoticeOff?: boolean } = {}) {
  const onAlertsChanged = vi.fn();
  const view = render(
    <SavedFilterRow
      filter={filter}
      onRename={vi.fn()}
      onDelete={vi.fn()}
      onAlertsChanged={onAlertsChanged}
      {...extra}
    />,
  );
  return { ...view, onAlertsChanged };
}
// a request that answers when the test says so
function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('SavedFilterRow', () => {
  it.each(['light', 'dark'] as const)(
    'shows the name, the values, the order and the day it was saved, and passes axe (%s)',
    async (scheme) => {
      const { container } = render(
        <SavedFilterRow
          filter={FILTER}
          onRename={vi.fn()}
          onDelete={vi.fn()}
          onAlertsChanged={vi.fn()}
        />,
        { scheme },
      );

      const row = screen.getByRole('article', { name: 'Ponta Negra casas' });
      expect(
        within(row).getByRole('heading', { level: 2, name: 'Ponta Negra casas' }),
      ).toBeVisible();
      expect(
        within(row).getByText('Estado: RN · Cidade: Natal · Bairro: Ponta Negra · Tipo: Casa'),
      ).toBeVisible();
      expect(row).toHaveTextContent('Ordem: Lance mínimo (menor primeiro) · salvo em 02/11/2026');
      expect(row.querySelector('time')).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('"Ver imóveis" is a link to the search that applies the filter', () => {
    render(
      <SavedFilterRow
        filter={FILTER}
        onRename={vi.fn()}
        onDelete={vi.fn()}
        onAlertsChanged={vi.fn()}
      />,
    );

    expect(screen.getByRole('link', { name: 'Ver imóveis: Ponta Negra casas' })).toHaveAttribute(
      'href',
      '/search?state=RN&city=Natal&neighborhood=Ponta+Negra&propertyType=Casa&sort=price_asc',
    );
  });

  it('asks to rename and to delete this filter', async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    const onDelete = vi.fn();
    render(
      <SavedFilterRow
        filter={FILTER}
        onRename={onRename}
        onDelete={onDelete}
        onAlertsChanged={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Renomear: Ponta Negra casas' }));
    await user.click(screen.getByRole('button', { name: 'Excluir: Ponta Negra casas' }));

    expect(onRename).toHaveBeenCalledWith(FILTER);
    expect(onDelete).toHaveBeenCalledWith(FILTER);
  });

  it('leaves the order out when it was saved without one, and says every property for no value', () => {
    render(
      <SavedFilterRow
        filter={{ ...FILTER, filters: {} }}
        onRename={vi.fn()}
        onDelete={vi.fn()}
        onAlertsChanged={vi.fn()}
      />,
    );

    const row = screen.getByRole('article', { name: 'Ponta Negra casas' });
    expect(within(row).getByText('Todos os imóveis')).toBeVisible();
    expect(row).not.toHaveTextContent('Ordem');
    expect(row).toHaveTextContent('Salvo em 02/11/2026');
  });

  describe('the alert switch (4A)', () => {
    it('reads a filter without the alert fields as off, with the caption that says how to turn it on', () => {
      rowWith(FILTER);

      expect(alertsToggle()).not.toBeChecked();
      expect(screen.getByText('Alertas desligados')).toBeVisible();
      expect(
        screen.getByText('Ligue para receber os imóveis novos deste filtro no resumo diário.'),
      ).toBeVisible();
    });

    it('names the switch by its visible words and the filter, and describes it with the caption', () => {
      rowWith(FILTER);

      expect(alertsToggle()).toHaveAccessibleDescription(
        'Ligue para receber os imóveis novos deste filtro no resumo diário.',
      );
      // a real <label>: its words are the start of the switch's name (WCAG 2.5.3)
      expect(screen.getByText('Avisar sobre novidades', { selector: 'label' })).toBeVisible();
    });

    it('shows a filter with alerts on: checked, "Alertas ligados" and the Brasília day, with no count of properties', () => {
      rowWith(ON);

      expect(alertsToggle()).toBeChecked();
      expect(screen.getByText('Alertas ligados')).toBeVisible();
      const caption = screen.getByText(/^Ligado em/);
      // 22:30 on 10/12 in Brasília is already 11/12 in UTC (DS-26, DS-29)
      expect(caption).toHaveTextContent(
        'Ligado em 10/12/2026. Os imóveis de agora não contam como novos.',
      );
      expect(caption).not.toHaveTextContent(/\d+ imóveis/);
      expect(caption.querySelector('time')).toBeInTheDocument();
    });

    it('does not make up a day when the API sent none', () => {
      rowWith({ ...ON, alertsEnabledAt: null });

      expect(alertsToggle()).toBeChecked();
      expect(
        screen.getByText('Os imóveis de quando o alerta foi ligado não contam como novos.'),
      ).toBeVisible();
    });

    it('turns the alerts on: sends only `enabled`, holds the switch with "Salvando" and shows the answer only once the API gives it', async () => {
      const user = userEvent.setup();
      const request = held<SavedFilter>();
      env.setFilterAlerts.mockReturnValue(request.promise);
      const { rerender, onAlertsChanged } = rowWith(FILTER);

      await user.click(alertsToggle());

      expect(env.setFilterAlerts).toHaveBeenCalledWith('f1', true);
      expect(alertsToggle()).toBeDisabled();
      expect(alertsToggle()).toHaveAttribute('aria-busy', 'true');
      expect(alertsToggle()).toBeChecked();
      expect(screen.getByRole('status')).toHaveTextContent('Salvando');
      expect(screen.queryByText('Alertas desligados')).not.toBeInTheDocument();
      expect(onAlertsChanged).not.toHaveBeenCalled();

      request.resolve(ON);
      await waitFor(() => expect(onAlertsChanged).toHaveBeenCalledWith(ON, true));
      rerender(
        <SavedFilterRow
          filter={ON}
          onRename={vi.fn()}
          onDelete={vi.fn()}
          onAlertsChanged={onAlertsChanged}
        />,
      );
      expect(alertsToggle()).toBeEnabled();
      expect(alertsToggle()).toBeChecked();
      expect(screen.getByText('Alertas ligados')).toBeVisible();
      expect(screen.queryByText('Salvando')).not.toBeInTheDocument();
    });

    it('turns the alerts off, and says it through onAlertsChanged', async () => {
      const user = userEvent.setup();
      const off: SavedFilter = { ...FILTER, alertsEnabled: false, alertsEnabledAt: null };
      env.setFilterAlerts.mockResolvedValue(off);
      const { onAlertsChanged } = rowWith(ON);

      await user.click(alertsToggle());

      expect(env.setFilterAlerts).toHaveBeenCalledWith('f1', false);
      await waitFor(() => expect(onAlertsChanged).toHaveBeenCalledWith(off, false));
    });

    it('gives the keyboard its switch back when the request ends, as disabling it dropped the focus (DS-21)', async () => {
      const user = userEvent.setup();
      const request = held<SavedFilter>();
      env.setFilterAlerts.mockReturnValue(request.promise);
      rowWith(FILTER);

      await user.click(alertsToggle());
      expect(alertsToggle()).toHaveFocus();
      // what a browser does with the focus of a control that becomes disabled (jsdom does not):
      // it is left on nothing
      const elsewhere = document.body.appendChild(document.createElement('button'));
      elsewhere.focus();
      elsewhere.remove();
      expect(document.body).toHaveFocus();
      request.resolve(ON);

      await waitFor(() => expect(alertsToggle()).toBeEnabled());
      expect(alertsToggle()).toHaveFocus();
    });

    it('leaves focus where the person went while the request was running', async () => {
      const user = userEvent.setup();
      const request = held<SavedFilter>();
      env.setFilterAlerts.mockReturnValue(request.promise);
      rowWith(FILTER);

      await user.click(alertsToggle());
      await user.click(screen.getByRole('button', { name: 'Renomear: Ponta Negra casas' }));
      request.resolve(ON);

      await waitFor(() => expect(alertsToggle()).toBeEnabled());
      expect(screen.getByRole('button', { name: 'Renomear: Ponta Negra casas' })).toHaveFocus();
    });

    it('changes nothing when nobody is signed in any more (the context answers null)', async () => {
      const user = userEvent.setup();
      env.setFilterAlerts.mockResolvedValue(null);
      const { onAlertsChanged } = rowWith(FILTER);

      await user.click(alertsToggle());

      await waitFor(() => expect(alertsToggle()).toBeEnabled());
      expect(alertsToggle()).not.toBeChecked();
      expect(onAlertsChanged).not.toHaveBeenCalled();
    });

    it.each([
      ['a fault of the server', new ApiError('INTERNAL_ERROR', {}, 500)],
      ['a lost connection', new Error('Failed to fetch')],
      ['an answer that is no error body', new ApiError('UNKNOWN', {}, 502)],
    ])(
      'says it could not turn them on after %s, and the switch stays off and usable',
      async (_name, error) => {
        const user = userEvent.setup();
        env.setFilterAlerts.mockRejectedValue(error);
        const { onAlertsChanged } = rowWith(FILTER);

        await user.click(alertsToggle());

        expect(await screen.findByRole('alert')).toHaveTextContent(
          'Não foi possível ligar os alertas. Tente de novo.',
        );
        expect(alertsToggle()).not.toBeChecked();
        expect(alertsToggle()).toBeEnabled();
        expect(screen.getByText('Alertas desligados')).toBeVisible();
        expect(onAlertsChanged).not.toHaveBeenCalled();
      },
    );

    it('says it could not turn them off, and the switch stays on', async () => {
      const user = userEvent.setup();
      env.setFilterAlerts.mockRejectedValue(new ApiError('INTERNAL_ERROR', {}, 500));
      rowWith(ON);

      await user.click(alertsToggle());

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Não foi possível desligar os alertas. Tente de novo.',
      );
      expect(alertsToggle()).toBeChecked();
      expect(alertsToggle()).toBeEnabled();
    });

    it('explains the filter the search refuses (400 VALIDATION_FAILED) and keeps the switch off and held', async () => {
      const user = userEvent.setup();
      env.setFilterAlerts.mockRejectedValue(new ApiError('VALIDATION_FAILED', {}, 400));
      rowWith(FILTER);

      await user.click(alertsToggle());

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Este filtro tem valores que a busca não aceita mais. Salve o filtro de novo pela busca para ligar os alertas.',
      );
      expect(alertsToggle()).not.toBeChecked();
      // trying again would be refused the same way
      expect(alertsToggle()).toBeDisabled();
      expect(alertsToggle()).toHaveAccessibleDescription(/valores que a busca não aceita mais/);
    });

    it('says to try again in a moment on 429, and the switch stays where it was and usable', async () => {
      const user = userEvent.setup();
      env.setFilterAlerts.mockRejectedValue(new ApiError('TOO_MANY_REQUESTS', {}, 429));
      rowWith(FILTER);

      await user.click(alertsToggle());

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Você mexeu nos alertas muitas vezes. Tente de novo em instantes.',
      );
      expect(alertsToggle()).not.toBeChecked();
      expect(alertsToggle()).toBeEnabled();
    });

    it('clears the error when the person tries again', async () => {
      const user = userEvent.setup();
      env.setFilterAlerts.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', {}, 500));
      const request = held<SavedFilter>();
      env.setFilterAlerts.mockReturnValueOnce(request.promise);
      rowWith(FILTER);
      await user.click(alertsToggle());
      await screen.findByRole('alert');

      await user.click(alertsToggle());

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      request.resolve(ON);
    });

    it('warns, with a link to the preferences, only when the alerts are on and the e-mail notice is off (6A)', () => {
      rowWith(ON, { emailNoticeOff: true });

      expect(
        screen.getByText(
          'Você desligou este aviso nas preferências, então nenhum e-mail é enviado.',
        ),
      ).toBeVisible();
      expect(screen.getByRole('link', { name: 'Abrir notificações' })).toHaveAttribute(
        'href',
        '/profile/notifications',
      );
    });

    it.each([
      ['alerts on and the notice on', ON, false],
      ['alerts off and the notice off', FILTER, true],
    ])('shows no warning with %s', (_name, filter, emailNoticeOff) => {
      rowWith(filter, { emailNoticeOff });

      expect(screen.queryByText(/Você desligou este aviso/)).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Abrir notificações' })).not.toBeInTheDocument();
    });
  });
});
