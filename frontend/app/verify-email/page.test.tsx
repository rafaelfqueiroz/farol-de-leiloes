import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResendVerificationProvider } from '@/app/contexts/ResendVerificationContext';
import { ApiError } from '@/lib/api-error';
import messages from '@/messages/pt-BR.json';
import { axe, renderWithProviders as render } from '@/test/render';
import Page from './page';

function VerifyEmailPage() {
  return (
    <ResendVerificationProvider>
      <Page />
    </ResendVerificationProvider>
  );
}

// SPEC-001: the holding page of an account that has not confirmed its email yet.
const env = vi.hoisted(() => ({
  push: vi.fn(),
  resend: vi.fn(),
  logout: vi.fn(),
  auth: {} as Record<string, unknown>,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: env.push }) }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => env.auth }));

function setAuth(overrides: Record<string, unknown> = {}) {
  env.auth = {
    user: { email: 'ana@exemplo.test' },
    loading: false,
    isAuthenticated: true,
    emailVerified: false,
    resendVerificationEmail: env.resend,
    logout: env.logout,
    ...overrides,
  };
}

beforeEach(() => {
  env.push.mockReset();
  env.resend.mockReset();
  env.logout.mockReset();
  setAuth();
});

const t = messages.verifyEmail.pending;

describe('VerifyEmailPage', () => {
  it('has one h1 inside a main and names the e-mail', async () => {
    const { container } = render(<VerifyEmailPage />);

    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: t.title })).toBeInTheDocument();
    expect(screen.getByText('ana@exemplo.test')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('names the address the email was sent to and has no accessibility violations', async () => {
    const { container } = render(<VerifyEmailPage />);

    expect(screen.getByRole('heading', { name: 'Verifique seu e-mail' })).toBeVisible();
    expect(screen.getByText('ana@exemplo.test')).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows only a spinner while the session is read', () => {
    setAuth({ loading: true });
    render(<VerifyEmailPage />);

    // the spinner is aria-hidden and the only heading is the loading h1, visually hidden
    expect(screen.getByRole('progressbar', { hidden: true })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: t.title })).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(env.push).not.toHaveBeenCalled();
  });

  it('keeps one hidden h1 while the session loads', () => {
    setAuth({ loading: true });
    render(<VerifyEmailPage />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('main')).toBeInTheDocument();
  });

  it('sends a visitor to the login', () => {
    setAuth({ isAuthenticated: false, user: null });
    const { container } = render(<VerifyEmailPage />);

    expect(env.push).toHaveBeenCalledWith('/login');
    expect(container).toBeEmptyDOMElement();
  });

  it('sends a signed-out visitor to the sign-in page', () => {
    setAuth({ isAuthenticated: false });
    render(<VerifyEmailPage />);

    expect(env.push).toHaveBeenCalledWith('/login');
  });

  it('sends an already verified account home', () => {
    setAuth({ emailVerified: true });
    const { container } = render(<VerifyEmailPage />);

    expect(env.push).toHaveBeenCalledWith('/');
    expect(container).toBeEmptyDOMElement();
  });

  it('SPEC-005 BR-005-03: sends a verified account to the page named by a safe ?next', () => {
    window.history.pushState({}, '', '/verify-email?next=%2Fsearch%3Fcity%3DS%25C3%25A3o');
    setAuth({ emailVerified: true });
    render(<VerifyEmailPage />);

    expect(env.push).toHaveBeenCalledWith('/search?city=S%C3%A3o');
    window.history.pushState({}, '', '/');
  });

  it('SPEC-005: an unsafe ?next is ignored', () => {
    window.history.pushState({}, '', '/verify-email?next=https%3A%2F%2Fevil.example');
    setAuth({ emailVerified: true });
    render(<VerifyEmailPage />);

    expect(env.push).toHaveBeenCalledWith('/');
    window.history.pushState({}, '', '/');
  });

  it('resends the e-mail and confirms it', async () => {
    env.resend.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<VerifyEmailPage />);

    await user.click(screen.getByRole('button', { name: t.resend }));

    expect(env.resend).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('alert')).toHaveTextContent(t.sent);
  });

  it('asks for a new email and confirms it was sent', async () => {
    env.resend.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<VerifyEmailPage />);

    await user.click(screen.getByRole('button', { name: 'Reenviar e-mail de verificação' }));

    expect(env.resend).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(messages.verifyEmail.pending.sent)).toBeVisible();
  });

  it('disables the button while the email is being sent', async () => {
    let finish: () => void = () => undefined;
    env.resend.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    render(<VerifyEmailPage />);

    await user.click(screen.getByRole('button', { name: 'Reenviar e-mail de verificação' }));

    expect(screen.getByRole('button', { name: 'Enviando...' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    finish();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Reenviar e-mail de verificação' }),
      ).not.toHaveAttribute('aria-disabled'),
    );
  });

  it('shows the catalogue message of the code when the resend is refused', async () => {
    env.resend.mockRejectedValue(new ApiError('EMAIL_ALREADY_VERIFIED', {}, 409));
    const user = userEvent.setup();
    render(<VerifyEmailPage />);

    await user.click(screen.getByRole('button', { name: 'Reenviar e-mail de verificação' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      messages.errors.EMAIL_ALREADY_VERIFIED,
    );
    expect(screen.queryByText(messages.verifyEmail.pending.sent)).not.toBeInTheDocument();
  });

  it('signs out and goes to the sign-in page', async () => {
    env.logout.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<VerifyEmailPage />);

    await user.click(screen.getByRole('button', { name: messages.common.signOut }));

    expect(env.logout).toHaveBeenCalledTimes(1);
    expect(env.push).toHaveBeenCalledWith('/login');
  });

  it('signs out and goes to the login', async () => {
    env.logout.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<VerifyEmailPage />);

    await user.click(screen.getByRole('button', { name: 'Sair' }));

    expect(env.logout).toHaveBeenCalledTimes(1);
    expect(env.push).toHaveBeenCalledWith('/login');
  });
});
