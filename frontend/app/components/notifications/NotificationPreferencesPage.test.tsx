import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import { ResendVerificationProvider } from '@/app/contexts/ResendVerificationContext';
import { bumpAuthGeneration } from '@/lib/api-client';
import { ApiError } from '@/lib/api-error';
import { renderWithProviders } from '@/test/render';
import Page from './NotificationPreferencesPage';
import {
  PREFERENCES,
  SWITCHES,
  answer,
  json,
  optional,
  withEvent,
  type PreferenceFixture,
} from './notifications-test-support';

// the root layout's provider of the wait between confirmation links
function NotificationPreferencesPage() {
  return (
    <ResendVerificationProvider>
      <Page />
    </ResendVerificationProvider>
  );
}

const env = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  reportClientError: vi.fn(),
  refreshReminders: vi.fn(),
}));
vi.mock('@/app/contexts/RemindersContext', () => ({
  useReminders: () => ({ refreshReminders: env.refreshReminders }),
}));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: env.reportClientError }));

const resend = vi.fn();
const refreshUser = vi.fn();
const fetchMock = vi.fn();
// the count of scheduled reminders, asked when the reminders switch is turned off
const countMock = vi.fn();

const signedIn = (emailVerified = true) => ({
  isAuthenticated: true,
  user: { _id: 'u1', email: 'ana@exemplo.com.br', emailVerified },
  resendVerificationEmail: resend,
  refreshUser,
});

beforeEach(() => {
  env.auth = signedIn();
  resend.mockReset().mockResolvedValue(120);
  refreshUser.mockReset().mockResolvedValue(undefined);
  env.reportClientError.mockReset();
  env.refreshReminders.mockReset().mockResolvedValue(undefined);
  countMock.mockReset().mockImplementation(async () => json({ count: 0 }));
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url === SCHEDULED_COUNT_URL ? countMock() : fetchMock(url, init),
  );
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

const URL = '/api/notifications/preferences';
/** Frame F4a: how many reminders turning reminder e-mails off would cancel. */
const SCHEDULED_COUNT_URL = '/api/reminders/scheduled/count';

/** The page's own calls: a GET of the list, and the PUTs a test answers one by one. */
function serve(list: PreferenceFixture[] = PREFERENCES) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === URL && (init?.method ?? 'GET') === 'GET') return answer(list);
    throw new Error(`unexpected call ${init?.method ?? 'GET'} ${url}`);
  });
}
const puts = () =>
  fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT');
const onlyPut = () => {
  const [call] = puts();
  if (!call) throw new Error('no PUT was sent');
  return call;
};
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string) as unknown;

/** The next PUT answers with this; the page's GET keeps answering with the list. */
function answerPut(
  response: Response | Promise<Response>,
  list: PreferenceFixture[] = PREFERENCES,
) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url !== URL) throw new Error(`unexpected call ${url}`);
    return (init?.method ?? 'GET') === 'GET' ? answer(list) : response;
  });
}

const loaded = async () => {
  renderWithProviders(<NotificationPreferencesPage />);
  await screen.findByRole('switch', { name: SWITCHES.changes });
};

// TS-19, TS-20. SPEC-008 BR-008-02: each switch saves at once; BR-008-07: account notices are
// shown, never switchable; BR-008-05: only what the API offers the account is shown.
describe('NotificationPreferencesPage: the page', () => {
  it('shows the title, the three cards and the switches of the frame, as the API has them', async () => {
    serve([
      ...PREFERENCES.slice(0, 3),
      optional('SAVED_FILTER_NEW_PROPERTIES', 'DIGEST', true),
      optional('FOLLOWED_PROPERTY_CHANGE', 'DIGEST', false),
      optional('PROPERTY_DATE_REMINDER', 'INDIVIDUAL', true),
    ]);
    await loaded();

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Notificações' })).toBeVisible();
    expect(
      screen.getByText('Escolha quais avisos você recebe. Todos os horários são de Brasília.'),
    ).toBeVisible();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(['Avisos sobre imóveis', 'Lembretes', 'Avisos da conta']);
    expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.changes })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).toBeChecked();
    expect(screen.getAllByRole('switch')).toHaveLength(3);
  });

  it('says the channel in the two cards that have switches: the E-mail chip and the line under it', async () => {
    serve();
    await loaded();

    const properties = screen.getByRole('region', { name: 'Avisos sobre imóveis' });
    const reminders = screen.getByRole('region', { name: 'Lembretes' });
    for (const card of [properties, reminders]) {
      expect(within(card).getByText('E-mail')).toBeVisible();
      expect(within(card).getByText('Por enquanto os avisos chegam só por e-mail.')).toBeVisible();
    }
    const account = screen.getByRole('region', { name: 'Avisos da conta' });
    expect(within(account).queryByText('Por enquanto os avisos chegam só por e-mail.')).toBeNull();
  });

  it('describes each switch and links to where the choice is made (frame)', async () => {
    serve();
    await loaded();

    expect(
      screen.getByRole('switch', { name: SWITCHES.newProperties }),
    ).toHaveAccessibleDescription(
      'Só chegam os filtros com alerta ligado. Você liga o alerta em Filtros salvos.',
    );
    expect(screen.getByRole('link', { name: 'Ir para Filtros salvos' })).toHaveAttribute(
      'href',
      '/saved-filters',
    );
    expect(screen.getByRole('link', { name: 'Ver meus lembretes' })).toHaveAttribute(
      'href',
      '/reminders',
    );
  });

  it('shows the account notices as text with "Sempre enviado" and no switch (BR-008-07)', async () => {
    serve();
    await loaded();

    const account = screen.getByRole('region', { name: 'Avisos da conta' });
    expect(within(account).queryByRole('switch')).toBeNull();
    expect(within(account).queryByRole('checkbox')).toBeNull();
    for (const label of [
      'Confirmação de e-mail',
      'Recuperação de senha',
      'Convite de um escritório',
    ]) {
      expect(within(account).getByText(label)).toBeVisible();
    }
    expect(within(account).getAllByText('Sempre enviado')).toHaveLength(3);
  });

  it('ignores an event the frame does not have, without a row or a crash (Radar, Journey, a new one)', async () => {
    serve([
      ...PREFERENCES,
      optional('RADAR_NEW_OPPORTUNITIES', 'DIGEST'),
      optional('JOURNEY_PHASE_ADVANCED', 'INDIVIDUAL'),
      optional('SOMETHING_ADDED_LATER', 'INDIVIDUAL'),
      { ...optional('JOURNEY_CLOSED', 'INDIVIDUAL'), locked: true, optional: false },
    ]);
    await loaded();

    expect(screen.getAllByRole('switch')).toHaveLength(3);
    expect(screen.queryByText(/RADAR|JOURNEY|SOMETHING/)).toBeNull();
    const account = screen.getByRole('region', { name: 'Avisos da conta' });
    expect(within(account).getAllByText('Sempre enviado')).toHaveLength(3);
  });

  it('shows no row for an event the API does not offer the account, and no empty card', async () => {
    serve([
      ...PREFERENCES.slice(0, 3),
      optional('SAVED_FILTER_NEW_PROPERTIES', 'DIGEST'),
      optional('PROPERTY_DATE_REMINDER', 'INDIVIDUAL'),
    ]);
    renderWithProviders(<NotificationPreferencesPage />);
    await screen.findByRole('switch', { name: SWITCHES.newProperties });

    expect(screen.queryByRole('switch', { name: SWITCHES.changes })).toBeNull();
    expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).toBeInTheDocument();
  });

  it('leaves out the card of which the account is offered nothing', async () => {
    serve([
      ...PREFERENCES.slice(0, 3),
      optional('SAVED_FILTER_NEW_PROPERTIES', 'DIGEST'),
      optional('FOLLOWED_PROPERTY_CHANGE', 'DIGEST'),
    ]);
    renderWithProviders(<NotificationPreferencesPage />);
    await screen.findByRole('switch', { name: SWITCHES.changes });

    expect(screen.queryByRole('region', { name: 'Lembretes' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Avisos sobre imóveis' })).toBeVisible();
  });

  it('renders no account row for an account event the API does not list as locked', async () => {
    serve([
      optional('EMAIL_CONFIRMATION', 'DIGEST'), // not locked: the API did not say it is an account notice
      ...PREFERENCES.slice(1),
    ]);
    await loaded();

    const account = screen.getByRole('region', { name: 'Avisos da conta' });
    expect(within(account).queryByText('Confirmação de e-mail')).toBeNull();
    expect(within(account).getAllByText('Sempre enviado')).toHaveLength(2);
  });
});

describe('NotificationPreferencesPage: loading and load failure', () => {
  it('shows the title and a skeleton, announced politely, while the list is read', async () => {
    let release: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (release = resolve)));
    renderWithProviders(<NotificationPreferencesPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Notificações' })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Carregando suas notificações');
    expect(screen.queryByRole('switch')).toBeNull();

    await act(async () => release(answer(PREFERENCES)));
    expect(await screen.findByRole('switch', { name: SWITCHES.changes })).toBeInTheDocument();
    expect(screen.queryByText(/Carregando suas notificações/)).toBeNull();
  });

  it('shows the error state with a retry when the list cannot be read, and reads again on retry', async () => {
    fetchMock.mockResolvedValueOnce(json({ code: 'INTERNAL_ERROR', context: {} }, 500));
    const user = userEvent.setup();
    renderWithProviders(<NotificationPreferencesPage />);

    expect(
      await screen.findByRole('heading', { name: 'Não foi possível carregar suas notificações' }),
    ).toBeVisible();
    expect(screen.getByText('Tente novamente para ver suas preferências.')).toBeVisible();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(env.reportClientError).toHaveBeenCalledTimes(1);

    serve();
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));

    expect(await screen.findByRole('switch', { name: SWITCHES.changes })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('treats an answer that is not the list as a failed load, never a half-drawn page', async () => {
    fetchMock.mockResolvedValueOnce(json({ unexpected: true }));
    renderWithProviders(<NotificationPreferencesPage />);

    expect(
      await screen.findByRole('heading', { name: 'Não foi possível carregar suas notificações' }),
    ).toBeVisible();
  });

  it('treats a failed connection as a failed load', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    renderWithProviders(<NotificationPreferencesPage />);

    expect(
      await screen.findByRole('heading', { name: 'Não foi possível carregar suas notificações' }),
    ).toBeVisible();
  });
});

describe('NotificationPreferencesPage: saving a switch (BR-008-02)', () => {
  it('sends only the changed event, by e-mail, shows "Preferência salva" and keeps the answer of the API', async () => {
    serve();
    answerPut(answer(withEvent(PREFERENCES, 'FOLLOWED_PROPERTY_CHANGE', false)));
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));

    await waitFor(() => expect(puts()).toHaveLength(1));
    const [url, init] = onlyPut() as [string, RequestInit];
    expect(url).toBe(URL);
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(bodyOf(onlyPut())).toEqual({
      preferences: [{ eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: false }],
    });
    expect(await screen.findByText('Preferência salva')).toBeVisible();
    expect(screen.getByRole('switch', { name: SWITCHES.changes })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).toBeChecked();
  });

  it('turns an event back on with enabled true', async () => {
    const off = withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', false);
    serve(off);
    answerPut(answer(PREFERENCES), off);
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.reminders }));

    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(bodyOf(onlyPut())).toEqual({
      preferences: [{ eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: true }],
    });
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: SWITCHES.reminders })).toBeChecked(),
    );
  });

  it('shows the new position at once and holds that switch (only it) until the API answers', async () => {
    serve();
    let release: (response: Response) => void = () => undefined;
    answerPut(new Promise<Response>((resolve) => (release = resolve)));
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));

    const held = screen.getByRole('switch', { name: SWITCHES.changes });
    expect(held).not.toBeChecked(); // optimistic
    expect(held).toBeDisabled();
    expect(held).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).toBeEnabled();
    expect(screen.queryByText('Preferência salva')).toBeNull();

    await act(async () =>
      release(answer(withEvent(PREFERENCES, 'FOLLOWED_PROPERTY_CHANGE', false))),
    );
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: SWITCHES.changes })).toBeEnabled(),
    );
    expect(screen.getByText('Preferência salva')).toBeVisible();
  });

  it('gives the keyboard back the switch it used: focus is on it again once saved (DS-21)', async () => {
    serve();
    answerPut(answer(withEvent(PREFERENCES, 'FOLLOWED_PROPERTY_CHANGE', false)));
    const user = userEvent.setup();
    await loaded();
    const toggle = screen.getByRole('switch', { name: SWITCHES.changes });
    toggle.focus();

    await user.keyboard(' ');

    await waitFor(() => expect(screen.getByText('Preferência salva')).toBeVisible());
    expect(screen.getByRole('switch', { name: SWITCHES.changes })).toHaveFocus();
  });

  it('saves two switches at once without one answer undoing the other', async () => {
    serve();
    const releases: ((response: Response) => void)[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url !== URL) throw new Error(`unexpected call ${url}`);
      if ((init?.method ?? 'GET') === 'GET') return answer(PREFERENCES);
      return new Promise<Response>((resolve) => releases.push(resolve));
    });
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));
    await user.click(screen.getByRole('switch', { name: SWITCHES.reminders }));
    await waitFor(() => expect(releases).toHaveLength(2));
    const release = (index: number, response: Response) => releases[index]?.(response);

    // the first answer knows nothing of the second change yet
    await act(async () =>
      release(0, answer(withEvent(PREFERENCES, 'FOLLOWED_PROPERTY_CHANGE', false))),
    );
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).not.toBeChecked();
    await act(async () =>
      release(
        1,
        answer(
          withEvent(
            withEvent(PREFERENCES, 'FOLLOWED_PROPERTY_CHANGE', false),
            'PROPERTY_DATE_REMINDER',
            false,
          ),
        ),
      ),
    );

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: SWITCHES.reminders })).toBeEnabled(),
    );
    expect(screen.getByRole('switch', { name: SWITCHES.changes })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).not.toBeChecked();
  });

  it('never lets the older answer of one save undo another switch whose answer came first (security review, P3)', async () => {
    serve();
    const releases: ((response: Response) => void)[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url !== URL) throw new Error(`unexpected call ${url}`);
      if ((init?.method ?? 'GET') === 'GET') return answer(PREFERENCES);
      return new Promise<Response>((resolve) => releases.push(resolve));
    });
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.newProperties }));
    await user.click(screen.getByRole('switch', { name: SWITCHES.reminders }));
    await waitFor(() => expect(releases).toHaveLength(2));

    // the second save is answered first, with both off; the first answer was made before it and
    // still has the reminders on
    await act(async () =>
      releases[1]?.(
        answer(
          withEvent(
            withEvent(PREFERENCES, 'SAVED_FILTER_NEW_PROPERTIES', false),
            'PROPERTY_DATE_REMINDER',
            false,
          ),
        ),
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: SWITCHES.reminders })).toBeEnabled(),
    );
    await act(async () =>
      releases[0]?.(answer(withEvent(PREFERENCES, 'SAVED_FILTER_NEW_PROPERTIES', false))),
    );

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeEnabled(),
    );
    expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).not.toBeChecked();
  });
});

describe('NotificationPreferencesPage: what a successful save keeps (code review P3-3)', () => {
  it.each([
    ['an empty list', () => json({ preferences: [] })],
    ['an answer that is not the list', () => json({ unexpected: true })],
    ['a body that is not JSON', () => new Response('ok', { status: 200 })],
    ['no body at all', () => new Response(null, { status: 200 })],
  ])(
    'keeps the new position and shows the toast when the API answered 200 with %s (it saved)',
    async (_name, body) => {
      serve();
      answerPut(body());
      const user = userEvent.setup();
      await loaded();

      await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));

      expect(await screen.findByText('Preferência salva')).toBeVisible();
      const toggle = screen.getByRole('switch', { name: SWITCHES.changes });
      expect(toggle).not.toBeChecked();
      expect(toggle).toBeEnabled();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeChecked();
    },
  );
});

describe('NotificationPreferencesPage: two saves under way (code review P3-3)', () => {
  /** Every PUT waits for the test to answer it; the list is read as usual. */
  function deferredPuts() {
    serve();
    const releases: ((response: Response) => void)[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url !== URL) throw new Error(`unexpected call ${url}`);
      if ((init?.method ?? 'GET') === 'GET') return answer(PREFERENCES);
      return new Promise<Response>((resolve) => releases.push(resolve));
    });
    return (index: number, response: Response) => releases[index]?.(response);
  }

  it('rolls back only the switch whose save failed: the one still under way keeps its new position', async () => {
    const release = deferredPuts();
    const user = userEvent.setup();
    await loaded();
    await user.click(screen.getByRole('switch', { name: SWITCHES.newProperties }));
    await user.click(screen.getByRole('switch', { name: SWITCHES.reminders }));

    await act(async () => release(0, json({ code: 'INTERNAL_ERROR', context: {} }, 500)));

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeEnabled(),
    );
    expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeChecked(); // back
    const second = screen.getByRole('switch', { name: SWITCHES.reminders });
    expect(second).not.toBeChecked(); // still the position asked for
    expect(second).toBeDisabled(); // and still held

    await act(async () =>
      release(1, answer(withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', false))),
    );

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: SWITCHES.reminders })).toBeEnabled(),
    );
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeChecked();
  });

  it('leaves a switch that was already saved as it is when another one fails afterwards', async () => {
    const release = deferredPuts();
    const user = userEvent.setup();
    await loaded();
    await user.click(screen.getByRole('switch', { name: SWITCHES.newProperties }));
    await user.click(screen.getByRole('switch', { name: SWITCHES.reminders }));

    await act(async () =>
      release(1, answer(withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', false))),
    );
    await screen.findByText('Preferência salva');
    await act(async () => release(0, json({ code: 'INTERNAL_ERROR', context: {} }, 500)));

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeEnabled(),
    );
    expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).not.toBeChecked();
  });
});

describe('NotificationPreferencesPage: focus after a save (code review P3-3)', () => {
  it('does not take focus back when the person moved on while the save was under way', async () => {
    serve();
    let release: (response: Response) => void = () => undefined;
    answerPut(new Promise<Response>((resolve) => (release = resolve)));
    const user = userEvent.setup();
    await loaded();
    screen.getByRole('switch', { name: SWITCHES.changes }).focus();
    await user.keyboard(' ');
    const elsewhere = screen.getByRole('link', { name: 'Ver meus lembretes' });
    act(() => elsewhere.focus());

    await act(async () =>
      release(answer(withEvent(PREFERENCES, 'FOLLOWED_PROPERTY_CHANGE', false))),
    );

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: SWITCHES.changes })).toBeEnabled(),
    );
    expect(elsewhere).toHaveFocus();
  });

  it('does not move focus to a switch that was changed without holding it (hadFocus false)', async () => {
    serve();
    answerPut(answer(withEvent(PREFERENCES, 'FOLLOWED_PROPERTY_CHANGE', false)));
    await loaded();
    expect(document.body).toHaveFocus();

    // changed by script, never focused: nobody's focus was on it to give back
    await act(async () => screen.getByRole('switch', { name: SWITCHES.changes }).click());

    await screen.findByText('Preferência salva');
    expect(screen.getByRole('switch', { name: SWITCHES.changes })).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });
});

describe('NotificationPreferencesPage: a save that fails', () => {
  it.each([
    [
      'the API answers with a server error',
      () => json({ code: 'INTERNAL_ERROR', context: {} }, 500),
    ],
    ['the API cannot be reached', () => Promise.reject(new TypeError('fetch failed'))],
    [
      'the API answers with something that is not an error body',
      () => new Response('<html>', { status: 502 }),
    ],
  ])('rolls the switch back and says it was not saved when %s', async (_name, failure) => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url === URL && (init?.method ?? 'GET') === 'GET' ? answer(PREFERENCES) : failure(),
    );
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não foi possível salvar. Tente de novo.',
    );
    const toggle = screen.getByRole('switch', { name: SWITCHES.changes });
    expect(toggle).toBeChecked(); // as it was
    expect(toggle).toBeEnabled();
    expect(screen.queryByText('Preferência salva')).toBeNull();
    expect(env.reportClientError).toHaveBeenCalled();
  });

  it('says what the API said when it refuses with a code the catalogue knows (NOTIFICATION_EVENT_NOT_OFFERED)', async () => {
    serve();
    answerPut(json({ code: 'NOTIFICATION_EVENT_NOT_OFFERED', context: {} }, 422));
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Essa notificação não está disponível para a sua conta.',
    );
    expect(screen.getByRole('switch', { name: SWITCHES.changes })).toBeChecked();
    // a refusal the API explains is not a fault of the app: nothing is reported
    expect(env.reportClientError).not.toHaveBeenCalled();
  });

  it('tells the account it changed things too often on 429, and rolls the switch back', async () => {
    serve();
    answerPut(json({ code: 'TOO_MANY_REQUESTS', context: {} }, 429));
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.reminders }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Você alterou as preferências muitas vezes. Tente de novo em instantes.',
    );
    expect(screen.queryByText('Não foi possível salvar. Tente de novo.')).toBeNull();
    const toggle = screen.getByRole('switch', { name: SWITCHES.reminders });
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    // the limit doing its job is not a fault: nothing is reported
    expect(env.reportClientError).not.toHaveBeenCalled();
  });

  it('reads a 429 by its status when the body carries no code', async () => {
    serve();
    answerPut(new Response('', { status: 429 }));
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.reminders }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Você alterou as preferências muitas vezes.',
    );
  });

  it('clears the failure when the next change is saved', async () => {
    serve();
    answerPut(json({ code: 'INTERNAL_ERROR', context: {} }, 500));
    const user = userEvent.setup();
    await loaded();
    await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));
    await screen.findByRole('alert');

    answerPut(answer(withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', false)));
    await user.click(screen.getByRole('switch', { name: SWITCHES.reminders }));

    await screen.findByText('Preferência salva');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ties the failure to its switch: described by it only while it shows (code review P3-5)', async () => {
    serve();
    answerPut(json({ code: 'INTERNAL_ERROR', context: {} }, 500));
    const user = userEvent.setup();
    await loaded();
    const description =
      'Preço que caiu, passou a aceitar financiamento ou FGTS, nova data, mudança de modalidade ou imóvel que saiu da lista. Vale para favoritos e filtros com alerta.';
    expect(screen.getByRole('switch', { name: SWITCHES.changes })).toHaveAccessibleDescription(
      description,
    );

    await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));
    await screen.findByRole('alert');

    expect(screen.getByRole('switch', { name: SWITCHES.changes })).toHaveAccessibleDescription(
      `${description} Não foi possível salvar. Tente de novo.`,
    );
    // another switch is not described by it
    expect(
      screen.getByRole('switch', { name: SWITCHES.reminders }),
    ).not.toHaveAccessibleDescription(/Não foi possível salvar/);

    answerPut(answer(withEvent(PREFERENCES, 'FOLLOWED_PROPERTY_CHANGE', false)));
    await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));
    await screen.findByText('Preferência salva');
    expect(screen.getByRole('switch', { name: SWITCHES.changes })).toHaveAccessibleDescription(
      description,
    );
  });

  it('keeps the other switches as they were when one save fails', async () => {
    serve();
    answerPut(json({ code: 'INTERNAL_ERROR', context: {} }, 500));
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.newProperties }));
    await screen.findByRole('alert');

    expect(screen.getByRole('switch', { name: SWITCHES.newProperties })).toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.changes })).toBeChecked();
    expect(screen.getByRole('switch', { name: SWITCHES.reminders })).toBeChecked();
  });
});

describe('NotificationPreferencesPage: an e-mail that is not confirmed (BR-008-08)', () => {
  it('warns above the cards, keeps the switches usable and resends the link', async () => {
    env.auth = signedIn(false);
    serve();
    const user = userEvent.setup();
    await loaded();

    expect(
      screen.getByText(
        'Confirme seu e-mail para receber estes avisos. Os avisos da conta continuam chegando.',
      ),
    ).toBeVisible();
    for (const name of Object.values(SWITCHES)) {
      expect(screen.getByRole('switch', { name })).toBeEnabled();
    }

    await user.click(screen.getByRole('button', { name: 'Reenviar link' }));

    expect(resend).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Enviamos um novo link para ana@exemplo.com.br.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reenviar em 2:00' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('still saves a switch while the e-mail is unconfirmed', async () => {
    env.auth = signedIn(false);
    serve();
    answerPut(answer(withEvent(PREFERENCES, 'FOLLOWED_PROPERTY_CHANGE', false)));
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('switch', { name: SWITCHES.changes }));

    expect(await screen.findByText('Preferência salva')).toBeVisible();
  });

  it('shows no warning for a confirmed account', async () => {
    serve();
    await loaded();

    expect(screen.queryByText(/Confirme seu e-mail/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reenviar link' })).toBeNull();
  });

  it('says why a resend failed, and lets the person try again', async () => {
    env.auth = signedIn(false);
    resend.mockRejectedValueOnce(new ApiError('TOO_MANY_ATTEMPTS', {}, 429));
    serve();
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('button', { name: 'Reenviar link' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Muitas tentativas. Tente de novo em 15 minutos',
    );
    expect(screen.getByRole('button', { name: 'Reenviar link' })).toBeEnabled();
  });

  it('refreshes the account when the e-mail turns out to be confirmed already', async () => {
    env.auth = signedIn(false);
    resend.mockRejectedValueOnce(new ApiError('EMAIL_ALREADY_VERIFIED', {}, 409));
    serve();
    const user = userEvent.setup();
    await loaded();

    await user.click(screen.getByRole('button', { name: 'Reenviar link' }));

    await waitFor(() => expect(refreshUser).toHaveBeenCalledTimes(1));
  });
});

// SPEC-008 BR-008-06 (frames F4a and F4d, owner-approved on issue #8): turning reminder e-mails off
// while reminders are scheduled asks first, with the count, and then cancels them.
describe('NotificationPreferencesPage: turning reminder e-mails off', () => {
  const OFF = withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', false);
  const TITLE = 'Desligar os lembretes por e-mail?';
  const reminders = () => screen.getByRole('switch', { name: SWITCHES.reminders });
  const saved = (cancelledReminders: number) => json({ preferences: OFF, cancelledReminders });

  async function open(count: number) {
    serve();
    countMock.mockImplementation(async () => json({ count }));
    const user = userEvent.setup();
    await loaded();
    await user.click(reminders());
    const dialog = await screen.findByRole('alertdialog', { name: TITLE });
    return { user, dialog };
  }

  it('counts first: the switch stays on, held and busy until the count arrives, and nothing is saved', async () => {
    serve();
    let release: (response: Response) => void = () => undefined;
    countMock.mockImplementation(() => new Promise<Response>((resolve) => (release = resolve)));
    const user = userEvent.setup();
    await loaded();

    await user.click(reminders());

    expect(reminders()).toBeChecked();
    expect(reminders()).toBeDisabled();
    expect(reminders()).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(puts()).toHaveLength(0);
    await act(async () => release(json({ count: 3 })));
    expect(await screen.findByRole('alertdialog', { name: TITLE })).toBeVisible();
    expect(countMock).toHaveBeenCalledTimes(1);
  });

  it('asks with the count, in the words of the frame, with the focus on the safe action', async () => {
    const { dialog } = await open(3);

    expect(dialog).toHaveAccessibleDescription(
      /Você tem 3 lembretes agendados\. Eles serão cancelados e você não receberá os e-mails\./,
    );
    expect(
      within(dialog).getByText('Ligar os e-mails de novo não restaura os lembretes cancelados.'),
    ).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Manter lembretes' })).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Desligar e cancelar' })).toBeEnabled();
    // "e-mail" never breaks at its hyphen in the question
    expect(within(dialog).getByText('e-mail')).toHaveStyle({ whiteSpace: 'nowrap' });
    expect(puts()).toHaveLength(0);
  });

  it('says it for one reminder (state 1)', async () => {
    const { dialog } = await open(1);

    expect(
      within(dialog).getByText(
        'Você tem 1 lembrete agendado. Ele será cancelado e você não receberá o e-mail.',
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText('Ligar os e-mails de novo não restaura o lembrete cancelado.'),
    ).toBeVisible();
  });

  it.each(['the button', 'Escape'])(
    'keeps everything when closed by %s: nothing is saved and the focus returns to the switch',
    async (how) => {
      const { user, dialog } = await open(3);

      if (how === 'Escape') await user.keyboard('{Escape}');
      else await user.click(within(dialog).getByRole('button', { name: 'Manter lembretes' }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(puts()).toHaveLength(0);
      expect(reminders()).toBeChecked();
      await waitFor(() => expect(reminders()).toHaveFocus());
    },
  );

  it('confirmed: locks the dialog while saving, then says how many were cancelled and reloads the reminders (states 2 and 6)', async () => {
    const { user, dialog } = await open(3);
    let release: (response: Response) => void = () => undefined;
    answerPut(new Promise<Response>((resolve) => (release = resolve)));

    await user.click(within(dialog).getByRole('button', { name: 'Desligar e cancelar' }));

    expect(bodyOf(onlyPut())).toEqual({
      preferences: [{ eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false }],
    });
    expect(within(dialog).getByRole('button', { name: 'Desligando…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(within(dialog).getByRole('button', { name: 'Manter lembretes' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeVisible();

    await act(async () => release(saved(3)));

    expect(await screen.findByText('Preferência salva. 3 lembretes cancelados.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(reminders()).not.toBeChecked();
    await waitFor(() => expect(reminders()).toHaveFocus());
    expect(env.refreshReminders).toHaveBeenCalled();
  });

  it('reports what was actually cancelled, not what the dialog counted', async () => {
    const { user, dialog } = await open(3);
    answerPut(saved(1));

    await user.click(within(dialog).getByRole('button', { name: 'Desligar e cancelar' }));

    expect(await screen.findByText('Preferência salva. 1 lembrete cancelado.')).toBeVisible();
  });

  it.each([
    ['the server fails', () => json({ code: 'INTERNAL_ERROR', context: {} }, 500)],
    ['the API cannot be reached', () => Promise.reject(new TypeError('fetch failed'))],
  ])(
    'when %s, the dialog says nothing was saved and stays; nothing changed (state 3)',
    async (_why, failure) => {
      const { user, dialog } = await open(3);
      fetchMock.mockImplementation(async () => failure());

      await user.click(within(dialog).getByRole('button', { name: 'Desligar e cancelar' }));

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'Não foi possível salvar. Tente de novo.',
      );
      expect(within(dialog).getByRole('button', { name: 'Desligar e cancelar' })).toBeEnabled();
      await user.click(within(dialog).getByRole('button', { name: 'Manter lembretes' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(reminders()).toBeChecked();
      expect(env.refreshReminders).not.toHaveBeenCalled();
    },
  );

  it('says it was changed too often in the dialog on 429', async () => {
    const { user, dialog } = await open(3);
    answerPut(json({ code: 'TOO_MANY_REQUESTS', context: {} }, 429));

    await user.click(within(dialog).getByRole('button', { name: 'Desligar e cancelar' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Você alterou as preferências muitas vezes. Tente de novo em instantes.',
    );
    expect(env.reportClientError).not.toHaveBeenCalled();
  });

  it('with none scheduled, saves at once with no dialog (state 5)', async () => {
    serve();
    answerPut(saved(0));
    const user = userEvent.setup();
    await loaded();

    await user.click(reminders());

    expect(await screen.findByText('Preferência salva')).toBeVisible();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(reminders()).not.toBeChecked();
  });

  it.each([
    ['fails', () => json({ code: 'INTERNAL_ERROR', context: {} }, 500)],
    ['cannot be read', () => json({ unexpected: true })],
  ])(
    'when the count %s, says so under the row and turns nothing off (state 4)',
    async (_how, count) => {
      serve();
      countMock.mockImplementation(async () => count());
      const user = userEvent.setup();
      await loaded();

      await user.click(reminders());

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Não foi possível salvar. Tente de novo.',
      );
      expect(reminders()).toBeChecked();
      expect(reminders()).toBeEnabled();
      expect(puts()).toHaveLength(0);
    },
  );

  it('turning them on again asks nothing and restores nothing', async () => {
    serve(OFF);
    answerPut(json({ preferences: PREFERENCES, cancelledReminders: 0 }), OFF);
    const user = userEvent.setup();
    await loaded();

    await user.click(reminders());

    expect(await screen.findByText('Preferência salva')).toBeVisible();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // the one count is the load's, for the note of frame F5e
    expect(countMock).toHaveBeenCalledTimes(1);
  });
});

// SC-02, BR-001-18: what the page holds and has under way belongs to one account. Another account can
// take the page over (a sign-in in this tab) while the reminders are being counted or confirmed.
describe('NotificationPreferencesPage: another account takes over with the page open (SC-02)', () => {
  const OFF = withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', false);
  const reminders = () => screen.getByRole('switch', { name: SWITCHES.reminders });

  async function open(count: () => Promise<Response>) {
    serve();
    countMock.mockImplementation(count);
    const user = userEvent.setup();
    const view = renderWithProviders(<NotificationPreferencesPage />);
    await screen.findByRole('switch', { name: SWITCHES.changes });
    await user.click(reminders());
    return { user, view };
  }

  const takeOver = (view: ReturnType<typeof renderWithProviders>) => {
    bumpAuthGeneration();
    env.auth = {
      ...signedIn(),
      user: { _id: 'u2', email: 'bia@exemplo.com.br', emailVerified: true },
    };
    view.rerender(<NotificationPreferencesPage />);
  };

  const held = () => {
    let release: (response: Response) => void = () => undefined;
    const answered = new Promise<Response>((resolve) => (release = resolve));
    return { answered, release: (response: Response) => release(response) };
  };

  it.each([0, 3])(
    'a count of %i that arrives after the switch saves nothing and asks nothing of the next account',
    async (count) => {
      const counting = held();
      const { view } = await open(() => counting.answered);

      takeOver(view);
      await screen.findByRole('switch', { name: SWITCHES.changes });
      await act(async () => counting.release(json({ count })));

      expect(puts()).toHaveLength(0);
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(reminders()).toBeChecked();
      expect(reminders()).toBeEnabled();
    },
  );

  it('an open confirmation goes away, and the preferences of the new account are read', async () => {
    const { view } = await open(async () => json({ count: 3 }));
    await screen.findByRole('alertdialog');
    serve(OFF); // the next account has them off

    takeOver(view);

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(reminders()).not.toBeChecked());
    expect(puts()).toHaveLength(0);
  });

  it.each([
    ['answers', () => json({ count: 0 })],
    ['fails', () => json({ code: 'INTERNAL_ERROR', context: {} }, 500)],
  ])(
    'a session change while counting, then the count %s: nothing is saved or said and the switch is free again',
    async (_how, answerCount) => {
      const counting = held();
      await open(() => counting.answered);

      bumpAuthGeneration();
      await act(async () => counting.release(answerCount()));

      expect(puts()).toHaveLength(0);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(reminders()).toBeChecked();
      expect(reminders()).toBeEnabled();
    },
  );
});

// SPEC-008 BR-008-38 (frame F5e): off by a one-click unsubscribe, with reminders still
// scheduled: the note under the switch says what becomes of them.
describe('NotificationPreferencesPage: reminder e-mails off with reminders scheduled', () => {
  const OFF = withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', false);
  const NOTE = /serão? cancelados? na hora do envio/;
  const reminders = () => screen.getByRole('switch', { name: SWITCHES.reminders });

  it.each([
    [
      3,
      '3 lembretes agendados serão cancelados na hora do envio, se você não ligar os lembretes antes.',
    ],
    [
      1,
      '1 lembrete agendado será cancelado na hora do envio, se você não ligar os lembretes antes.',
    ],
  ])('notes it under the switch with %i scheduled', async (count, text) => {
    serve(OFF);
    countMock.mockImplementation(async () => json({ count }));
    await loaded();

    const note = await screen.findByText(text);
    expect(note.closest('[role="note"]')).not.toBeNull();
    expect(reminders().closest('li')).toContainElement(note);
    // DS-21: the note is read with its switch, after what the switch is
    expect(reminders()).toHaveAccessibleDescription(
      `Um e-mail na hora que você escolheu em cada lembrete. ${text}`,
    );
  });

  it('says nothing with none scheduled, or with the e-mails on, which asks for no count', async () => {
    serve(OFF);
    await loaded();
    await waitFor(() => expect(countMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(NOTE)).toBeNull();

    cleanup();
    countMock.mockClear();
    serve();
    await loaded();
    expect(countMock).not.toHaveBeenCalled();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('says nothing when the count cannot be read, and reports it', async () => {
    serve(OFF);
    countMock.mockImplementation(async () => json({ code: 'UNKNOWN', context: {} }, 500));
    await loaded();

    await waitFor(() =>
      expect(env.reportClientError).toHaveBeenCalledWith(expect.anything(), {
        where: 'NotificationPreferencesPage.countReminders',
      }),
    );
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('drops the note once they are on again, with no dialog', async () => {
    serve(OFF);
    countMock.mockImplementation(async () => json({ count: 3 }));
    const user = userEvent.setup();
    await loaded();
    await screen.findByText(NOTE);
    answerPut(json({ preferences: PREFERENCES, cancelledReminders: 0 }), OFF);

    await user.click(reminders());

    expect(reminders()).toBeChecked();
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

// DS-19, DS-21: the line under a row can be below the window's edge, and the alert at the top above
// it, so each is scrolled into view each time it appears.
describe('NotificationPreferencesPage: a failed save comes into view', () => {
  const reminders = () => screen.getByRole('switch', { name: SWITCHES.reminders });

  /** jsdom scrolls nothing: the stub records what was asked into view, and goes with the test. */
  function watchScrolling() {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = function (this: Element, options) {
      scrolled(this, options);
    };
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });
    return scrolled;
  }

  it('brings the alert at the top into view when a save is rate limited, each time', async () => {
    serve();
    answerPut(json({ code: 'TOO_MANY_REQUESTS', context: {} }, 429));
    const scrolled = watchScrolling();
    const user = userEvent.setup();
    await loaded();

    for (const times of [1, 2]) {
      await user.click(reminders());
      await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(times));
      const alert = screen.getByRole('alert');

      expect(alert).toHaveTextContent('Você alterou as preferências muitas vezes.');
      const [element, options] = scrolled.mock.lastCall as [Element, unknown];
      expect(element).toContainElement(alert);
      expect(options).toEqual({ block: 'nearest' });
      // one live region, and the focus stays on the switch
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      await waitFor(() => expect(reminders()).toHaveFocus());
    }
  });

  // a browser drops the focus of a switch held while it saves, and giving it back scrolls to it
  it('brings the rate limit alert into view after the switch has its focus back', async () => {
    serve();
    let release: (response: Response) => void = () => undefined;
    answerPut(new Promise<Response>((resolve) => (release = resolve)));
    const scrolled = watchScrolling();
    const user = userEvent.setup();
    await loaded();
    await user.click(reminders());
    await waitFor(() => expect(reminders()).toBeDisabled());
    // jsdom leaves the focus on a disabled control: moved to a link and dropped, as a browser does
    act(() => {
      const [link] = screen.getAllByRole('link');
      link?.focus();
      link?.blur();
    });
    expect(document.body).toHaveFocus();
    const focused = vi.spyOn(reminders(), 'focus');

    await act(async () => release(json({ code: 'TOO_MANY_REQUESTS', context: {} }, 429)));

    await waitFor(() => expect(reminders()).toHaveFocus());
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(focused.mock.invocationCallOrder[0]).toBeLessThan(
      scrolled.mock.invocationCallOrder[0] as number,
    );
  });

  it('brings the line under the reminders switch into view when the count fails, each time', async () => {
    serve();
    countMock.mockImplementation(async () => json({ code: 'INTERNAL_ERROR', context: {} }, 500));
    const scrolled = watchScrolling();
    const user = userEvent.setup();
    await loaded();

    for (const times of [1, 2]) {
      await user.click(reminders());
      const alert = await screen.findByRole('alert');

      expect(alert).toHaveTextContent('Não foi possível salvar. Tente de novo.');
      expect(scrolled).toHaveBeenCalledTimes(times);
      const [element, options] = scrolled.mock.lastCall as [Element, unknown];
      expect(element).toContainElement(alert);
      // no `behavior`: nothing glides for a person who asked for less motion
      expect(options).toEqual({ block: 'nearest' });
      // one live region, and the focus stays on the switch
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      await waitFor(() => expect(reminders()).toHaveFocus());
    }
  });
});
