// SPEC-005 BR-005-03 with SPEC-001 BR-001-04/05: an account made by e-mail returns to the page it
// came from at once, and confirms the address later from the link in the e-mail, possibly much
// later and in a new tab. So the page to come back to waits in localStorage (shared by tabs),
// with the time it was kept: it lapses after 24 h, like the link itself (BR-001-05). A same-site
// path only, never a credential (SC-02): validated when stored AND when read (storage is writable
// by anything on the origin), and removed as soon as it is used. Storage can be blocked or throw:
// then the confirmed screen offers /search.
import { safeNextPath } from '@/lib/safe-redirect';

const KEY = 'farol.emailLinkReturn';
/** BR-001-05: the confirmation link lasts 24 hours. */
export const EMAIL_LINK_RETURN_TTL_MS = 24 * 60 * 60 * 1000;

/** Keeps `next` for the e-mail link; anything unsafe, or nothing, clears an older one. */
export function rememberEmailLinkReturn(next: string | null, now: number = Date.now()): void {
  try {
    const safe = safeNextPath(next);
    if (safe === null) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify({ path: safe, at: now }));
  } catch {
    // storage unavailable: the confirmed screen offers /search
  }
}

/** Drops the kept path: it belongs to the session that kept it (SC-02). */
export function forgetEmailLinkReturn(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // storage unavailable: nothing was kept
  }
}

/** The kept path when it is safe and under 24 h old, else null. It is removed either way. */
export function takeEmailLinkReturn(now: number = Date.now()): string | null {
  try {
    const stored = window.localStorage.getItem(KEY);
    window.localStorage.removeItem(KEY);
    if (stored === null) return null;
    const value: unknown = JSON.parse(stored);
    if (typeof value !== 'object' || value === null) return null;
    const { path, at } = value as { path?: unknown; at?: unknown };
    if (typeof path !== 'string' || typeof at !== 'number') return null;
    const age = now - at;
    // a time in the future is as untrustworthy as an expired one
    if (age < 0 || age > EMAIL_LINK_RETURN_TTL_MS) return null;
    return safeNextPath(path);
  } catch {
    return null;
  }
}
