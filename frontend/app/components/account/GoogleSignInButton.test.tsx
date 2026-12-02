import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import GoogleSignInButton from './GoogleSignInButton';

vi.mock('@/lib/env', () => ({ publicEnv: { apiUrl: 'http://api.example.test' } }));

describe('GoogleSignInButton', () => {
  it.each(['light', 'dark'] as const)('is a named button that passes axe (%s)', async (scheme) => {
    const { container } = renderWithProviders(<GoogleSignInButton />, { scheme });

    expect(screen.getByRole('button', { name: 'Entrar com Google' })).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('navigates to the API, which starts the Google flow', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { value: { ...original, assign }, writable: true });
    const user = userEvent.setup();
    renderWithProviders(<GoogleSignInButton />);

    await user.click(screen.getByRole('button', { name: 'Entrar com Google' }));

    expect(assign).toHaveBeenCalledWith('http://api.example.test/api/auth/google');
    Object.defineProperty(window, 'location', { value: original, writable: true });
  });

  it('SPEC-005 BR-005-03: keeps a safe next for the return from Google; an unsafe one is not kept', async () => {
    const original = window.location;
    Object.defineProperty(window, 'location', {
      value: { ...original, assign: vi.fn() },
      writable: true,
    });
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<GoogleSignInButton next="/search?city=S%C3%A3o" />);
    await user.click(screen.getByRole('button', { name: 'Entrar com Google' }));
    expect(window.sessionStorage.getItem('farol.signInReturn')).toBe('/search?city=S%C3%A3o');
    unmount();

    renderWithProviders(<GoogleSignInButton next="//evil.example" />);
    await user.click(screen.getByRole('button', { name: 'Entrar com Google' }));
    expect(window.sessionStorage.getItem('farol.signInReturn')).toBeNull();
    Object.defineProperty(window, 'location', { value: original, writable: true });
  });

  it('SPEC-010 BR-010-13: for a re-authentication it says so and starts the flow with intent=reauth', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { value: { ...original, assign }, writable: true });
    const user = userEvent.setup();
    const { container } = renderWithProviders(<GoogleSignInButton intent="reauth" />);

    await user.click(screen.getByRole('button', { name: 'Confirmar com o Google' }));

    expect(assign).toHaveBeenCalledWith('http://api.example.test/api/auth/google?intent=reauth');
    expect(screen.queryByRole('button', { name: 'Entrar com Google' })).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    Object.defineProperty(window, 'location', { value: original, writable: true });
  });
});
