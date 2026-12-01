// SPEC-005 BR-005-03: a Google sign-in leaves the site and comes back to `/auth/callback`, so the
// page to return to (a same-site path, never a credential) waits in sessionStorage meanwhile. It is
// validated when stored AND when read (storage is writable by anything on the origin), and removed
// as soon as it is read. Storage can be blocked or throw: then the person lands on `/`.
import { safeNextPath } from '@/lib/safe-redirect';

const KEY = 'farol.signInReturn';

/** Keeps `next` for the return from Google; anything unsafe, or nothing, clears an older one. */
export function rememberSignInReturn(next: string | null): void {
  try {
    const safe = safeNextPath(next);
    if (safe === null) window.sessionStorage.removeItem(KEY);
    else window.sessionStorage.setItem(KEY, safe);
  } catch {
    // storage unavailable: the return falls back to the home page
  }
}

/** The stored path when it is still a safe one, else null. It is removed either way. */
export function takeSignInReturn(): string | null {
  try {
    const stored = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    return safeNextPath(stored);
  } catch {
    return null;
  }
}
