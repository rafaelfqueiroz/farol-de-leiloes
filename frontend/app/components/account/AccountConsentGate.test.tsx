import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentLegalResponse } from '@/test/legal-fixtures';
import { renderWithProviders as render } from '@/test/render';
import AccountConsentGate from './AccountConsentGate';

const env = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  pathname: '/search',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => env.pathname,
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));

const member = (overrides: Record<string, unknown> = {}) => ({
  loading: false,
  logout: vi.fn(),
  refreshUser: vi.fn(),
  user: {
    termsAcceptanceRequired: false,
    documents: [],
    ...overrides,
  },
});

beforeEach(() => {
  env.pathname = '/search';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => currentLegalResponse()),
  );
});
afterEach(() => vi.unstubAllGlobals());

// BR-010-05: one place decides whether the re-acceptance dialog opens.
describe('AccountConsentGate', () => {
  it('shows nothing for a visitor, while the account loads, or when nothing is pending', () => {
    env.auth = { loading: false, user: null };
    const { rerender } = render(<AccountConsentGate />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    env.auth = { ...member(), loading: true };
    rerender(<AccountConsentGate />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    env.auth = member();
    rerender(<AccountConsentGate />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the re-acceptance dialog when the account must accept new versions', async () => {
    env.auth = member({ termsAcceptanceRequired: true });
    render(<AccountConsentGate />);

    expect(
      screen.getByRole('dialog', { name: 'Novos termos e política de privacidade' }),
    ).toBeVisible();
    await screen.findByText(/Termos de uso, versão 0.2/);
  });

  // BR-010-27: an API that still says the question is pending is not listened to: the channel does
  // not exist, so nobody is asked, with the documents accepted or right after accepting them
  it('opens nothing for a pending WhatsApp question in the answer of the server', () => {
    env.auth = member({ whatsappPromptPending: true });
    render(<AccountConsentGate />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['/termos', '/privacidade', '/profile/privacidade', '/conta-encerrada'])(
    'steps aside on %s: the documents and the rights stay reachable under a pending version (DL-010-03)',
    (pathname) => {
      env.pathname = pathname;
      env.auth = member({ termsAcceptanceRequired: true });
      render(<AccountConsentGate />);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    },
  );

  // SPEC-008 BR-008-12: stopping the e-mails never waits for the new terms
  it('never covers the unsubscribe page', () => {
    env.pathname = '/avisos/cancelar';
    env.auth = member({ termsAcceptanceRequired: true });

    render(<AccountConsentGate />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
