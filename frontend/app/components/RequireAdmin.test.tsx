import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders as render } from '@/test/render';
import RequireAdmin from './RequireAdmin';

// SPEC-002 BR-002-23 (frames of /admin): who is not an admin sees the access-denied screen.
const env = vi.hoisted(() => ({ auth: {} as { loading: boolean; isAdmin: boolean } }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));

const guarded = () => (
  <RequireAdmin>
    <p>conteúdo restrito</p>
  </RequireAdmin>
);

describe('RequireAdmin', () => {
  it.each(['light', 'dark'] as const)(
    'refuses an account that is not an admin (%s)',
    async (scheme) => {
      env.auth = { loading: false, isAdmin: false };
      const { container } = render(<main>{guarded()}</main>, { scheme });

      expect(screen.getByRole('heading', { level: 1, name: 'Acesso restrito' })).toBeVisible();
      expect(screen.getByText('Esta página é só para administradores.')).toBeVisible();
      expect(screen.getByRole('link', { name: 'Voltar ao início' })).toHaveAttribute('href', '/');
      expect(screen.queryByText('conteúdo restrito')).not.toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('shows nothing of the page while the session is read', () => {
    env.auth = { loading: true, isAdmin: false };
    render(guarded());

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByText('conteúdo restrito')).not.toBeInTheDocument();
  });

  it('shows the page to an admin', () => {
    env.auth = { loading: false, isAdmin: true };
    render(guarded());

    expect(screen.getByText('conteúdo restrito')).toBeVisible();
  });
});
