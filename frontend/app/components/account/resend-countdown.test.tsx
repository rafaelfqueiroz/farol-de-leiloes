import { act, fireEvent, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UnconfirmedEmailAlert from '@/app/components/notifications/UnconfirmedEmailAlert';
import RequestForm from '@/app/components/support/RequestForm';
import { ResendVerificationProvider } from '@/app/contexts/ResendVerificationContext';
import VerifyEmailPage from '@/app/verify-email/page';
import { ApiError } from '@/lib/api-error';
import messages from '@/messages/pt-BR.json';
import { axe, renderWithProviders } from '@/test/render';
import EmailVerificationBanner from './EmailVerificationBanner';

// SPEC-001 BR-001-04, BR-001-06, SC-04: the wait between two confirmation links, as the four
// screens that offer one show it. The server decides; the client only counts its seconds down.
const env = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  resend: vi.fn(),
  refresh: vi.fn(),
  check: vi.fn(),
}));

vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

function signIn(id: string | null, loading = false) {
  env.auth = {
    user: id ? { _id: id, email: `${id}@exemplo.test`, name: 'Ana', emailVerified: false } : null,
    loading,
    isAuthenticated: id !== null,
    emailVerified: false,
    sessionLookupFailed: false,
    resendVerificationEmail: env.resend,
    refreshUser: env.refresh,
    checkVerificationStatus: env.check,
    logout: vi.fn(),
    loadUser: vi.fn(),
  };
}

const ACCOUNT = 'conta-ana';
const EMAIL = `${ACCOUNT}@exemplo.test`;
const RESENT = `Enviamos um novo link para ${EMAIL}.`;
const REFUSED = messages.errors.CONFIRMATION_RESEND_LIMITED;

const limited = (retryAfterSeconds: number) =>
  new ApiError('CONFIRMATION_RESEND_LIMITED', { retryAfterSeconds }, 429);

const banner = () => <EmailVerificationBanner />;
const alert = () => <UnconfirmedEmailAlert email={EMAIL} />;
const support = () => <RequestForm email="suporte@farol.test" onSent={() => undefined} />;
const verifyEmail = () => <VerifyEmailPage />;

const SCREENS = [
  {
    screenName: 'shell banner',
    ui: banner,
    label: messages.account.emailBanner.resend,
    busy: messages.account.emailBanner.resending,
    sent: RESENT,
    notice: messages.account.emailBanner.unconfirmed,
  },
  {
    screenName: 'notification preferences',
    ui: alert,
    label: messages.account.emailBanner.resend,
    busy: messages.account.emailBanner.resending,
    sent: RESENT,
    notice: messages.notifications.preferences.unconfirmed,
  },
  {
    screenName: 'support',
    ui: support,
    label: messages.support.form.unconfirmed.resend,
    busy: messages.support.form.unconfirmed.resending,
    sent: RESENT,
    notice: messages.support.form.unconfirmed.title,
  },
  {
    screenName: 'verify-email',
    ui: verifyEmail,
    label: messages.verifyEmail.pending.resend,
    busy: messages.verifyEmail.pending.sending,
    sent: messages.verifyEmail.pending.sent,
    notice: messages.verifyEmail.pending.title,
  },
];

const inProvider = (ui: ReactElement) => (
  <ResendVerificationProvider>{ui}</ResendVerificationProvider>
);

/** Renders inside the one provider of the root layout; `show` changes what the page holds. */
function open(ui: ReactElement, scheme: 'light' | 'dark' = 'light') {
  const rendered = renderWithProviders(inProvider(ui), { scheme });
  return { ...rendered, show: (next: ReactElement) => rendered.rerender(inProvider(next)) };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function press(button: HTMLElement) {
  fireEvent.click(button);
  await advance(0);
}

const button = (name: string) => screen.getByRole('button', { name });

/** What a button shows: the labels it only keeps room for are hidden from everyone. */
function shown(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return copy.textContent ?? '';
}
const countdowns = () =>
  screen.queryAllByRole('button').filter((each) => /^Reenviar em /.test(shown(each)));
/** What the live regions hold now. */
const inLiveRegions = () =>
  [...document.querySelectorAll('[role="status"], [role="alert"]')]
    .map((region) => region.textContent ?? '')
    .join(' ');
const insideLiveRegion = (element: Element) =>
  element.closest('[role="status"], [role="alert"], [aria-live]') !== null;

/** Every text that a live region announces from here on, once per change. */
function recordAnnouncements() {
  const said: string[] = [];
  const read = () =>
    [...document.querySelectorAll('[role="status"], [role="alert"]')].map(
      (region) => region.textContent ?? '',
    );
  let before = read();
  const observer = new MutationObserver(() => {
    const now = read();
    const known = [...before];
    for (const text of now) {
      const at = known.indexOf(text);
      if (at >= 0) known.splice(at, 1);
      else if (text) said.push(text);
    }
    before = now;
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  return said;
}

beforeEach(() => {
  vi.useFakeTimers();
  env.resend.mockReset().mockResolvedValue(120);
  env.refresh.mockReset().mockResolvedValue(undefined);
  env.check.mockReset().mockResolvedValue(undefined);
  signIn(ACCOUNT);
});

afterEach(() => {
  vi.useRealTimers();
});

describe.each(SCREENS)('resend wait on $screenName', ({ ui, label, busy, sent, notice }) => {
  it('offers the link with no countdown before anything is asked', () => {
    open(ui());

    expect(button(label)).toBeEnabled();
    expect(button(label)).not.toHaveAttribute('aria-disabled');
    expect(countdowns()).toHaveLength(0);
  });

  it('sent: keeps the success text and the button, counting down from the server seconds', async () => {
    open(ui());

    await press(button(label));

    expect(screen.getByText(sent)).toBeVisible();
    const waiting = button('Reenviar em 2:00');
    expect(waiting).toHaveAttribute('aria-disabled', 'true');
    expect(waiting).not.toBeDisabled();
    await advance(1_000);
    expect(button('Reenviar em 1:59')).toBeInTheDocument();
    await advance(118_000);
    expect(button('Reenviar em 0:01')).toBeInTheDocument();
    await advance(1_000);

    expect(button(label)).not.toHaveAttribute('aria-disabled');
    expect(screen.getByText(sent)).toBeVisible();
    expect(countdowns()).toHaveLength(0);
  });

  it('refused: says so with the time left, and at zero the normal notice is back', async () => {
    env.resend.mockRejectedValueOnce(limited(102));
    open(ui());

    await press(button(label));

    expect(screen.getByText(REFUSED)).toBeVisible();
    expect(button('Reenviar em 1:42')).toHaveAttribute('aria-disabled', 'true');
    await advance(102_000);

    expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
    expect(screen.getByText(notice)).toBeVisible();
    expect(button(label)).not.toHaveAttribute('aria-disabled');
  });

  it('refused by the hourly limit: the same, with the longer time', async () => {
    env.resend.mockRejectedValueOnce(limited(2_830));
    open(ui());

    await press(button(label));

    expect(screen.getByText(REFUSED)).toBeVisible();
    expect(button('Reenviar em 47:10')).toBeInTheDocument();
    await advance(1_000);
    expect(button('Reenviar em 47:09')).toBeInTheDocument();
  });

  it.each([
    ['a failed send', 'INTERNAL_ERROR', 500],
    ['the per-address limit', 'TOO_MANY_REQUESTS', 429],
  ] as const)(
    '%s: its own message, the button enabled, no countdown',
    async (_case, code, status) => {
      env.resend.mockRejectedValueOnce(new ApiError(code, {}, status));
      open(ui());

      await press(button(label));

      expect(screen.getByText(messages.errors[code])).toBeVisible();
      expect(button(label)).toBeEnabled();
      expect(button(label)).not.toHaveAttribute('aria-disabled');
      expect(countdowns()).toHaveLength(0);
    },
  );

  it('sends one request while one is in flight, and none while waiting', async () => {
    let answer: (seconds: number) => void = () => undefined;
    env.resend.mockReturnValue(new Promise<number>((resolve) => (answer = resolve)));
    open(ui());

    fireEvent.click(button(label));
    expect(button(busy)).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(button(busy));
    await act(async () => answer(120));
    fireEvent.click(button('Reenviar em 2:00'));
    await advance(0);

    expect(env.resend).toHaveBeenCalledTimes(1);
  });

  it('keeps focus on the button through sending and waiting', async () => {
    open(ui());
    const element = button(label);
    element.focus();

    await press(element);

    expect(element).toHaveFocus();
    await advance(120_000);
    expect(element).toHaveFocus();
    expect(element).toBeInTheDocument();
  });

  it('announces the wait once, and never from a ticking button', async () => {
    open(ui());
    const said = recordAnnouncements();

    await press(button(label));
    await advance(10_000);

    expect(said.filter((text) => text.includes('Reenviar em'))).toEqual(['Reenviar em 2:00']);
    expect(said.filter((text) => text.includes(sent))).toHaveLength(1);
    expect(countdowns().map(insideLiveRegion)).toEqual([false]);
  });

  it('keeps the digits in columns while it counts', async () => {
    open(ui());

    await press(button(label));

    expect(button('Reenviar em 2:00')).toHaveStyle({ fontVariantNumeric: 'tabular-nums' });
  });

  // the widest of its labels keeps the room, so nothing moves from one state to the next
  it('keeps room for every label it can show, in every state', async () => {
    let answer: (seconds: number) => void = () => undefined;
    env.resend.mockReturnValue(new Promise<number>((resolve) => (answer = resolve)));
    open(ui());
    const element = button(label);
    const kept = () =>
      [...element.querySelectorAll('span[aria-hidden="true"]:not([role="progressbar"])')].map(
        (each) => {
          expect(each).toHaveStyle({ visibility: 'hidden' });
          return each.textContent;
        },
      );
    const room = [label, 'Reenviar em 120:00', busy];

    expect(kept()).toEqual(room);
    fireEvent.click(element);
    expect(kept()).toEqual(room);
    expect(element).toHaveAccessibleName(busy);
    await act(async () => answer(2_830));
    expect(kept()).toEqual(room);
    expect(element).toHaveAccessibleName('Reenviar em 47:10');
    await advance(2_830_000);
    expect(kept()).toEqual(room);
    expect(element).toHaveAccessibleName(label);
  });

  it.each([
    ['a sent link', () => Promise.resolve(120), sent],
    [
      'a failed send',
      () => Promise.reject(new ApiError('INTERNAL_ERROR', {}, 500)),
      messages.errors.INTERNAL_ERROR,
    ],
  ])('keeps the text of %s while asking again, and says it again', async (_case, outcome, text) => {
    env.resend.mockImplementationOnce(outcome);
    open(ui());
    await press(button(label));
    await advance(120_000);
    let answer: () => void = () => undefined;
    env.resend.mockReturnValueOnce(
      new Promise<void>((resolve) => (answer = resolve)).then(outcome),
    );
    const before = screen.getByText(text);

    await press(button(label));

    expect(button(busy)).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(text)).toBeVisible();
    await act(async () => answer());
    // the same words are new content, so a screen reader hears them again
    expect(screen.getByText(text)).not.toBe(before);
    expect(screen.getByText(text).closest('[role="status"], [role="alert"]')).not.toBeNull();
  });

  it.each(['light', 'dark'] as const)(
    'waiting has no accessibility violations (%s)',
    async (scheme) => {
      const { container } = open(ui(), scheme);
      await press(button(label));
      vi.useRealTimers();

      expect(await axe(container)).toHaveNoViolations();
    },
  );
});

describe('one countdown per account', () => {
  const both = (other: () => ReactElement) => (
    <>
      {banner()}
      {other()}
    </>
  );

  it.each([
    ['the notification preferences', alert],
    ['the support form', support],
  ])('is shared by the banner and %s, and said once', async (_where, other) => {
    open(both(other));
    const said = recordAnnouncements();

    // the button below the banner's
    await press(screen.getAllByRole('button').at(1) as HTMLElement);
    await advance(3_000);

    expect(countdowns().map(shown)).toEqual(['Reenviar em 1:57', 'Reenviar em 1:57']);
    expect(screen.getAllByText(RESENT)).toHaveLength(2);
    expect(said.filter((text) => text.includes(RESENT))).toHaveLength(1);
    expect(said.filter((text) => text.includes('Reenviar em'))).toEqual(['Reenviar em 2:00']);
    expect(env.resend).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the banner', 'the support form', support, 0],
    ['the support form', 'the banner', support, 1],
    ['the banner', 'the notification preferences', alert, 0],
    ['the notification preferences', 'the banner', alert, 1],
  ])(
    'a refusal asked from %s shows in %s too, said once, until the time is up',
    async (_asker, _other, other, asker) => {
      env.resend.mockRejectedValueOnce(limited(102));
      open(both(other));
      const notices = [
        messages.account.emailBanner.unconfirmed,
        other === alert
          ? messages.notifications.preferences.unconfirmed
          : messages.support.form.unconfirmed.title,
      ];
      const said = recordAnnouncements();

      await press(screen.getAllByRole('button').at(asker) as HTMLElement);

      expect(screen.getAllByText(REFUSED)).toHaveLength(2);
      expect(countdowns().map(shown)).toEqual(['Reenviar em 1:42', 'Reenviar em 1:42']);
      expect(said.filter((text) => text.includes(REFUSED))).toHaveLength(1);
      await advance(102_000);

      expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
      for (const notice of notices) expect(screen.getByText(notice)).toBeVisible();
      expect(countdowns()).toHaveLength(0);
      expect(env.resend).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps a failure with its place while another place asks', async () => {
    env.resend.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', {}, 500));
    env.resend.mockReturnValueOnce(new Promise(() => undefined));
    open(both(support));
    await press(button(messages.support.form.unconfirmed.resend));

    await press(button(messages.account.emailBanner.resend));

    expect(screen.getAllByText(messages.errors.INTERNAL_ERROR)).toHaveLength(1);
    expect(screen.getByText(messages.account.emailBanner.unconfirmed)).toBeVisible();
  });

  it.each([
    ['a sent link', () => Promise.resolve(120), RESENT],
    [
      'a failed send',
      () => Promise.reject(new ApiError('INTERNAL_ERROR', {}, 500)),
      messages.errors.INTERNAL_ERROR,
    ],
  ])(
    'drops the text of %s kept while asking again, when the account changes',
    async (_case, outcome, text) => {
      env.resend.mockImplementationOnce(outcome);
      env.resend.mockReturnValueOnce(new Promise(() => undefined));
      const { show } = open(banner());
      await press(button(messages.account.emailBanner.resend));
      await advance(120_000);
      await press(button(messages.account.emailBanner.resend));
      expect(screen.getByText(text)).toBeVisible();

      signIn('conta-bia');
      show(banner());

      expect(screen.queryByText(text)).not.toBeInTheDocument();
      expect(screen.getByText(messages.account.emailBanner.unconfirmed)).toBeVisible();
      expect(button(messages.account.emailBanner.resend)).not.toHaveAttribute('aria-disabled');
    },
  );

  it.each([
    ['the banner', banner],
    ['the notification preferences', alert],
    ['the support form', support],
  ])('%s starts clean for another account', async (_where, ui) => {
    env.resend.mockRejectedValueOnce(limited(102));
    const { show } = open(ui());
    await press(screen.getByRole('button'));

    signIn('conta-bia');
    show(ui());

    expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
    expect(countdowns()).toHaveLength(0);
    expect(screen.getByRole('button')).not.toHaveAttribute('aria-disabled');
  });

  it('empties the spoken wait a few seconds after it starts, and says the next one', async () => {
    open(banner());
    const said = recordAnnouncements();
    await press(button(messages.account.emailBanner.resend));
    expect(inLiveRegions()).toContain('Reenviar em 2:00');

    await advance(5_000);

    expect(inLiveRegions()).not.toContain('Reenviar em');
    expect(countdowns().map(shown)).toEqual(['Reenviar em 1:55']);
    await advance(115_000);
    await press(button(messages.account.emailBanner.resend));
    expect(said.filter((text) => text.includes('Reenviar em'))).toEqual([
      'Reenviar em 2:00',
      'Reenviar em 2:00',
    ]);
  });

  // the API says the address is confirmed, the account read again still says it is not
  it('frees every button when the account still reads unconfirmed after "already confirmed"', async () => {
    env.resend.mockRejectedValueOnce(new ApiError('EMAIL_ALREADY_VERIFIED', {}, 409));
    open(both(support));

    await press(button(messages.account.emailBanner.resend));

    expect(env.refresh).toHaveBeenCalledTimes(1);
    for (const each of screen.getAllByRole('button')) {
      expect(each).not.toHaveAttribute('aria-busy');
      expect(each).not.toHaveAttribute('aria-disabled');
    }
    expect(screen.queryByText(messages.errors.EMAIL_ALREADY_VERIFIED)).not.toBeInTheDocument();
    await press(button(messages.support.form.unconfirmed.resend));
    expect(env.resend).toHaveBeenCalledTimes(2);
  });

  it('reads the time left anew when a waiting button gets focus again', async () => {
    open(banner());
    const element = button(messages.account.emailBanner.resend);
    act(() => element.focus());
    await press(element);
    await advance(10_000);
    expect(element).toHaveAccessibleName('Reenviar em 2:00');

    act(() => element.blur());
    await advance(20_000);
    act(() => element.focus());

    expect(element).toHaveAccessibleName('Reenviar em 1:30');
    await advance(5_000);
    expect(element).toHaveAccessibleName('Reenviar em 1:30');
  });

  it('makes every button of the page busy, so no second request starts', async () => {
    env.resend.mockReturnValue(new Promise(() => undefined));
    open(both(support));

    await press(button(messages.account.emailBanner.resend));
    for (const each of screen.getAllByRole('button')) fireEvent.click(each);

    for (const each of screen.getAllByRole('button')) {
      expect(each).toHaveAttribute('aria-busy', 'true');
    }
    expect(env.resend).toHaveBeenCalledTimes(1);
  });

  it('leaves a failure with the place that asked', async () => {
    env.resend.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', {}, 500));
    open(both(support));

    await press(button(messages.support.form.unconfirmed.resend));

    expect(screen.getAllByText(messages.errors.INTERNAL_ERROR)).toHaveLength(1);
    expect(screen.getByText(messages.account.emailBanner.unconfirmed)).toBeVisible();
    expect(button(messages.account.emailBanner.resend)).not.toHaveAttribute('aria-disabled');
  });

  it('is kept when the person moves to another screen', async () => {
    const { show } = open(banner());
    await press(button(messages.account.emailBanner.resend));
    await advance(30_000);

    show(<></>);
    await advance(10_000);
    show(support());

    expect(button('Reenviar em 1:20')).toBeInTheDocument();
    expect(screen.getByText(RESENT)).toBeVisible();
  });

  it.each([
    ['another account signs in', ['conta-bia']],
    ['the person signs out', [null]],
    ['the session ends and another account signs in', ['loading', 'conta-bia']],
  ])('is cleared when %s, and does not come back', async (_case, changes) => {
    const { show } = open(banner());
    await press(button(messages.account.emailBanner.resend));

    for (const next of changes) {
      signIn(next === 'loading' ? null : next, next === 'loading');
      show(banner());
    }

    expect(countdowns()).toHaveLength(0);
    expect(screen.queryByText(RESENT)).not.toBeInTheDocument();
    expect(inLiveRegions()).not.toContain('Reenviar em');
    signIn(ACCOUNT);
    show(banner());
    expect(button(messages.account.emailBanner.resend)).not.toHaveAttribute('aria-disabled');
    expect(screen.getByText(messages.account.emailBanner.unconfirmed)).toBeVisible();
    expect(countdowns()).toHaveLength(0);
  });

  it.each([
    ['success', () => Promise.resolve(120)],
    ['refusal', () => Promise.reject(limited(102))],
  ])('drops a late %s of the previous account', async (_case, outcome) => {
    let answer: () => void = () => undefined;
    env.resend.mockReturnValueOnce(
      new Promise<void>((resolve) => (answer = resolve)).then(outcome),
    );
    const { show } = open(banner());
    fireEvent.click(button(messages.account.emailBanner.resend));

    signIn('conta-bia');
    show(banner());
    await act(async () => answer());

    expect(countdowns()).toHaveLength(0);
    expect(screen.queryByText(/^Enviamos um novo link/)).not.toBeInTheDocument();
    expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
    await press(button(messages.account.emailBanner.resend));
    expect(env.resend).toHaveBeenCalledTimes(2);
  });

  it('counts the time the device or the tab was away', async () => {
    open(banner());
    await press(button(messages.account.emailBanner.resend));

    // the clock moved on while no timer ran; the tab is shown again
    vi.setSystemTime(Date.now() + 90_000);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(button('Reenviar em 0:30')).toBeInTheDocument();
  });

  it('does not lengthen the wait when the wall clock is set back', async () => {
    open(banner());
    await press(button(messages.account.emailBanner.resend));

    vi.setSystemTime(Date.now() - 3_600_000);
    await advance(120_000);

    expect(button(messages.account.emailBanner.resend)).not.toHaveAttribute('aria-disabled');
  });

  it('keeps the name a focused button was read with, so it is not read again each second', async () => {
    open(banner());
    const element = button(messages.account.emailBanner.resend);
    act(() => element.focus());

    await press(element);
    await advance(5_000);

    expect(shown(element)).toBe('Reenviar em 1:55');
    expect(element).toHaveAccessibleName('Reenviar em 2:00');
    act(() => element.blur());
    expect(element).toHaveAccessibleName('Reenviar em 1:55');
    act(() => element.focus());
    await advance(5_000);
    expect(element).toHaveAccessibleName('Reenviar em 1:55');
  });

  it('shows no countdown when the answer carries no seconds', async () => {
    env.resend.mockResolvedValue(null);
    open(banner());

    await press(button(messages.account.emailBanner.resend));

    expect(screen.getByText(RESENT)).toBeVisible();
    expect(button(messages.account.emailBanner.resend)).not.toHaveAttribute('aria-disabled');
  });

  // the API's longest wait is an hour: a value far past it is not a wait, and must not reach the
  // screen (the countdown is drawn by the root provider, so a throw would take down every page)
  const UNUSABLE = [1e16, Number.MAX_SAFE_INTEGER, 7_201, 7_200.5, Infinity, NaN, -1, 0];

  it.each(UNUSABLE)(
    'shows no countdown for a sent link answered with %d seconds',
    async (seconds) => {
      env.resend.mockResolvedValue(seconds);
      open(banner());

      await press(button(messages.account.emailBanner.resend));

      expect(screen.getByText(RESENT)).toBeVisible();
      expect(button(messages.account.emailBanner.resend)).not.toHaveAttribute('aria-disabled');
      expect(countdowns()).toHaveLength(0);
    },
  );

  it.each(UNUSABLE)(
    'shows no countdown for a refusal answered with %d seconds',
    async (seconds) => {
      env.resend.mockRejectedValue(limited(seconds));
      open(banner());

      await press(button(messages.account.emailBanner.resend));

      expect(screen.getByText(REFUSED)).toBeVisible();
      expect(button(messages.account.emailBanner.resend)).not.toHaveAttribute('aria-disabled');
      expect(countdowns()).toHaveLength(0);
    },
  );

  it.each([7_200, 7_199.2])('still counts down a wait of %d seconds', async (seconds) => {
    env.resend.mockResolvedValue(seconds);
    open(banner());

    await press(button(messages.account.emailBanner.resend));

    expect(button('Reenviar em 120:00')).toHaveAttribute('aria-disabled', 'true');
  });

  it('never renders the account id', async () => {
    env.auth = {
      ...env.auth,
      user: { _id: 'id-that-must-not-show', email: EMAIL, emailVerified: false },
    };
    open(both(support));

    await press(button(messages.support.form.unconfirmed.resend));

    expect(document.body.innerHTML).not.toContain('id-that-must-not-show');
  });
});
