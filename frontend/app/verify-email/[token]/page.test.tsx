import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/pt-BR.json';
import { axe, renderWithProviders as render } from '@/test/render';
import { rememberEmailLinkReturn } from '@/lib/email-link-return';
import VerifyEmailTokenPage from './page';

// SPEC-001: opening the link of the confirmation email verifies the address on arrival.
const env = vi.hoisted(() => {
  const push = vi.fn();
  // Next's router and the auth context are stable objects; the page's effect depends on them
  return {
    push,
    router: { push },
    token: 'tok-abc' as string | undefined,
    auth: { refreshUser: vi.fn() },
  };
});
const fetchMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => env.router,
  useParams: () => ({ token: env.token }),
}));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
// a plain anchor: jsdom cannot navigate, the page only needs the href
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  env.push.mockReset();
  env.auth.refreshUser.mockReset().mockResolvedValue(undefined);
  env.token = 'tok-abc';
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const t = messages.verifyEmail.token;

const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValue({ ok: status < 400, status, json: async () => body });

describe('VerifyEmailTokenPage', () => {
  it('shows the verifying h1 while the token is checked', () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    render(<VerifyEmailTokenPage />);

    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: t.loadingTitle })).toBeInTheDocument();
  });

  it('refreshes the signed-in account once the address is verified, so the shell banner goes', async () => {
    answer(200, {});
    render(<VerifyEmailTokenPage />);

    await screen.findByRole('heading', { level: 1, name: t.successTitle });
    expect(env.auth.refreshUser).toHaveBeenCalledTimes(1);
  });

  it('does not refresh the account when the link is refused', async () => {
    answer(400, { code: 'INVALID_VERIFICATION_TOKEN', context: {} });
    render(<VerifyEmailTokenPage />);

    await screen.findByRole('heading', { level: 1, name: t.errorTitle });
    expect(env.auth.refreshUser).not.toHaveBeenCalled();
  });

  it('switches the h1 to "confirmed" and offers the way on', async () => {
    answer(200, {});
    const { container } = render(<VerifyEmailTokenPage />);

    expect(
      await screen.findByRole('heading', { level: 1, name: t.successTitle }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('link', { name: t.goToSearch })).toHaveAttribute('href', '/search');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('switches the h1 to the error state with the message and the way out', async () => {
    answer(400, { code: 'INVALID_TOKEN' });
    const { container } = render(<VerifyEmailTokenPage />);

    expect(
      await screen.findByRole('heading', { level: 1, name: t.errorTitle }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t.goToLogin })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('posts the token from the link to the BFF and says it is verifying meanwhile', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    render(<VerifyEmailTokenPage />);

    expect(screen.getByRole('heading', { name: 'Verificando e-mail...' })).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'tok-abc' }),
    });
  });

  it.each(['light', 'dark'] as const)(
    'TS-19: the confirmed screen has no accessibility violations (%s)',
    async (scheme) => {
      answer(200, {});
      const { container } = render(<VerifyEmailTokenPage />, { scheme });

      expect(await screen.findByRole('heading', { name: 'E-mail confirmado' })).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('BR-001-04: says the e-mail is confirmed and goes to /search, never to a bare /login, by itself or by link', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answer(200, {});
    render(<VerifyEmailTokenPage />);
    await screen.findByRole('heading', { level: 1, name: 'E-mail confirmado' });
    await act(async () => {});

    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(env.push).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: t.goToSearch })).toHaveAttribute('href', '/search');
    expect(screen.queryByRole('link', { name: t.goToLogin })).not.toBeInTheDocument();
  });

  it('BR-005-03: the button goes back to the page kept at sign-up, once', async () => {
    rememberEmailLinkReturn('/search?city=Rio&page=2');
    answer(200, {});
    const { container } = render(<VerifyEmailTokenPage />);

    const back = await screen.findByRole('link', { name: t.backToPage });
    expect(back).toHaveAttribute('href', '/search?city=Rio&page=2');
    expect(window.localStorage.getItem('farol.emailLinkReturn')).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('keeps the page when the link is refused, for the next try', async () => {
    rememberEmailLinkReturn('/plans');
    answer(400, { code: 'INVALID_VERIFICATION_TOKEN', context: {} });
    render(<VerifyEmailTokenPage />);

    await screen.findByRole('heading', { level: 1, name: t.errorTitle });
    expect(window.localStorage.getItem('farol.emailLinkReturn')).not.toBeNull();
  });

  it('falls back to /search when the kept page is unsafe or older than 24 h', async () => {
    window.localStorage.setItem(
      'farol.emailLinkReturn',
      JSON.stringify({ path: '/plans', at: Date.now() - 25 * 60 * 60 * 1000 }),
    );
    answer(200, {});
    render(<VerifyEmailTokenPage />);

    expect(await screen.findByRole('link', { name: t.goToSearch })).toHaveAttribute(
      'href',
      '/search',
    );
  });

  it('shows the catalogue message of the code when the link is invalid or expired', async () => {
    answer(400, { code: 'INVALID_VERIFICATION_TOKEN', context: {} });
    const { container } = render(<VerifyEmailTokenPage />);

    expect(await screen.findByRole('heading', { name: 'Erro na verificação' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(messages.errors.INVALID_VERIFICATION_TOKEN);
    expect(screen.getByRole('link', { name: 'Ir para o login' })).toHaveAttribute('href', '/login');
    expect(env.push).not.toHaveBeenCalled();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows the generic message when the API cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<VerifyEmailTokenPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.UNKNOWN);
  });

  it('does not call the API when the link carries no token', () => {
    env.token = undefined;
    render(<VerifyEmailTokenPage />);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
