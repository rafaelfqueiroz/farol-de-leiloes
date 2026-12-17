import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResendVerificationProvider } from '@/app/contexts/ResendVerificationContext';
import { ApiError } from '@/lib/api-error';
import messages from '@/messages/pt-BR.json';
import { axe, renderWithProviders } from '@/test/render';
import EmailVerificationBanner from './EmailVerificationBanner';

// TS-19: real theme (light and dark), real pt-BR catalogue, axe. Only the auth context is faked.
const env = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  resend: vi.fn(),
  refresh: vi.fn(),
  check: vi.fn(),
}));

vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));

function signIn(emailVerified: boolean | undefined) {
  env.auth = {
    user: { _id: 'u1', email: 'ana@exemplo.test', name: 'Ana', emailVerified },
    resendVerificationEmail: env.resend,
    refreshUser: env.refresh,
    checkVerificationStatus: env.check,
  };
}

beforeEach(() => {
  env.resend.mockReset();
  env.refresh.mockReset();
  env.check.mockReset().mockResolvedValue(undefined);
  signIn(false);
});

const banner = () => (
  <ResendVerificationProvider>
    <EmailVerificationBanner />
  </ResendVerificationProvider>
);
// the banner's own live line (the provider's, which says the wait, is beside it)
const said = (text: string | RegExp) =>
  screen.getAllByRole('status').find((region) => region.textContent?.match(text));

const UNCONFIRMED = 'Confirme seu e-mail para usar favoritos, filtros, lembretes e a calculadora.';

describe('EmailVerificationBanner', () => {
  it.each(['light', 'dark'] as const)(
    'frame 5: warns an unconfirmed account and offers "Reenviar link" (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(banner(), { scheme });

      expect(said(UNCONFIRMED)).toBeDefined();
      expect(screen.getByRole('button', { name: 'Reenviar link' })).toBeEnabled();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('shows nothing to a confirmed account, a guest or a user without the flag', () => {
    signIn(true);
    const confirmed = renderWithProviders(banner());
    expect(confirmed.container).toBeEmptyDOMElement();
    confirmed.unmount();

    env.auth = { user: null, resendVerificationEmail: env.resend, refreshUser: env.refresh };
    const guest = renderWithProviders(banner());
    expect(guest.container).toBeEmptyDOMElement();
    guest.unmount();

    signIn(undefined);
    const unknown = renderWithProviders(banner());
    expect(unknown.container).toBeEmptyDOMElement();
  });

  it('frame 5.3: after resending it says where the link went and the action waits', async () => {
    env.resend.mockResolvedValue(120);
    const user = userEvent.setup();
    const { container } = renderWithProviders(banner());

    await user.click(screen.getByRole('button', { name: 'Reenviar link' }));

    expect(await screen.findByText('Enviamos um novo link para ana@exemplo.test.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reenviar em 2:00' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(said('Enviamos um novo link')).toBeDefined();
    expect(env.resend).toHaveBeenCalledTimes(1);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('disables the action while the link is being sent', async () => {
    env.resend.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    renderWithProviders(banner());

    await user.click(screen.getByRole('button', { name: 'Reenviar link' }));

    expect(await screen.findByRole('button', { name: 'Enviando…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('shows the catalogue text of a throttled resend in the same banner and lets the person retry', async () => {
    env.resend.mockRejectedValueOnce(new ApiError('TOO_MANY_REQUESTS', {}, 429));
    env.resend.mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    const { container } = renderWithProviders(banner());

    await user.click(screen.getByRole('button', { name: 'Reenviar link' }));

    await waitFor(() => expect(said(messages.errors.TOO_MANY_REQUESTS)).toBeDefined());
    expect(screen.queryByText(UNCONFIRMED)).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(screen.getByRole('button', { name: 'Reenviar link' }));
    expect(await screen.findByText(/^Enviamos um novo link/)).toBeVisible();
  });

  it('EMAIL_ALREADY_VERIFIED refreshes the account instead of showing an error, and the banner goes with the flag', async () => {
    env.resend.mockRejectedValue(new ApiError('EMAIL_ALREADY_VERIFIED', {}, 409));
    env.refresh.mockImplementation(async () => signIn(true));
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(banner());

    await user.click(screen.getByRole('button', { name: 'Reenviar link' }));

    await waitFor(() => expect(env.refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(messages.errors.EMAIL_ALREADY_VERIFIED)).not.toBeInTheDocument();
    rerender(banner());
    expect(screen.queryByText(UNCONFIRMED)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('starts clean for another account', () => {
    const { rerender } = renderWithProviders(banner());
    env.auth = {
      user: { _id: 'u2', email: 'bia@exemplo.test', name: 'Bia', emailVerified: false },
      resendVerificationEmail: env.resend,
      refreshUser: env.refresh,
      checkVerificationStatus: env.check,
    };
    rerender(banner());

    expect(said(UNCONFIRMED)).toBeDefined();
  });

  // BR-001-04: the person confirms in another tab, then comes back to this one
  it('asks again whether the e-mail is confirmed when the tab is shown or focused, and goes away once it is', async () => {
    env.check.mockImplementation(async () => signIn(true));
    const { rerender } = renderWithProviders(banner());
    expect(env.check).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(env.check).toHaveBeenCalledTimes(1));
    rerender(banner());

    expect(screen.queryByText(UNCONFIRMED)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // a confirmed account no longer listens
    expect(env.check).toHaveBeenCalledTimes(1);
  });

  it('re-checks when the tab becomes visible, not when it is hidden', async () => {
    renderWithProviders(banner());

    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    visibility.mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(env.check).not.toHaveBeenCalled();

    visibility.mockReturnValue('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(env.check).toHaveBeenCalledTimes(1));
    visibility.mockRestore();
  });

  it('keeps the banner when the re-check fails', async () => {
    env.check.mockRejectedValue(new TypeError('Failed to fetch'));
    renderWithProviders(banner());

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(env.check).toHaveBeenCalledTimes(1));
    expect(said(UNCONFIRMED)).toBeDefined();
  });
});
