// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { DEACTIVATED_SIGN_IN_PATH, goToDeactivatedSignIn } from './deactivated-session';

const at = (pathname: string, search = '') => {
  const replace = vi.fn();
  return { location: { pathname, search, replace } as unknown as Location, replace };
};

describe('SPEC-009 BR-009-20: leaving for the sign-in page of a deactivated account', () => {
  it.each([
    ['/search', ''],
    ['/login', ''],
    ['/login', '?error=GOOGLE_SIGN_IN_FAILED'],
  ])('replaces %s%s with it', (pathname, search) => {
    const { location, replace } = at(pathname, search);

    expect(goToDeactivatedSignIn(location)).toBe(true);
    expect(replace).toHaveBeenCalledWith('/login?error=ACCOUNT_DEACTIVATED');
  });

  it('does nothing when already there, so it never reloads for ever', () => {
    const { location, replace } = at('/login', '?error=ACCOUNT_DEACTIVATED');

    expect(DEACTIVATED_SIGN_IN_PATH).toBe('/login?error=ACCOUNT_DEACTIVATED');
    expect(goToDeactivatedSignIn(location)).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });
});
