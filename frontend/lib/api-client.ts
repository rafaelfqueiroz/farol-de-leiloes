// Browser-side. The one way client code calls the same-origin BFF (`/api/*`).
//
// SC-02: the session lives in an httpOnly cookie the browser sends by itself. This module never
// sees, stores or sets a token and never builds an `Authorization` header: the BFF reads the
// cookie and talks to the backend.
//
// What it centralises: the JSON request body, the `ApiError` of a failed call (AR-37, AR-39: the
// caller turns it into text with `useApiErrorMessage`), and the one global reaction to a dead
// session (a 401 UNAUTHENTICATED), so no screen handles it on its own.
import { readApiError } from '@/lib/api-error';

export interface ApiRequestInit extends Omit<RequestInit, 'body' | 'headers' | 'credentials'> {
  /** The request body; sent as JSON with the matching `Content-Type`. */
  json?: unknown;
}

// BR-001-18, SC-02: the browser's session changes (sign-in, sign-out, a session that ended) while
// requests are still in flight, and an answer cannot tell which session its request was made
// under. The auth generation is that missing fact: a counter `AuthContext` bumps whenever the
// session changes. A request notes the generation when it starts; a 401 UNAUTHENTICATED that comes
// back after the generation moved belongs to an older session and is ignored.
let authGeneration = 0;

/** The number of session changes so far; compare it with the value captured at the start of a call. */
export function currentAuthGeneration(): number {
  return authGeneration;
}

/** Marks a session change: every call still in flight now belongs to an older generation. */
export function bumpAuthGeneration(): void {
  authGeneration += 1;
}

type SessionEndedListener = () => void;
const sessionEndedListeners = new Set<SessionEndedListener>();

/**
 * Subscribes to "the session ended": the BFF answered 401 UNAUTHENTICATED to a request made under
 * the current session (not a stale one, see the auth generation), so the session is gone, expired
 * or revoked. The BFF does not clear the cookie for it; the dead cookie is refused by the backend
 * and replaced by the next sign-in. `AuthContext` listens and signs the user out in the UI. Returns the
 * unsubscribe function.
 */
export function onSessionEnded(listener: SessionEndedListener): () => void {
  sessionEndedListeners.add(listener);
  return () => {
    sessionEndedListeners.delete(listener);
  };
}

// SC-02, BR-001-18: the calls that start a session. They wait for a sign-out under way, so it can
// never end the session they are about to start.
const STARTS_SESSION = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/google/exchange',
  '/api/auth/google/complete',
]);
let signOutUnderWay: Promise<unknown> | null = null;

/** Holds every call that starts a session until `done` settles. */
export function holdSignInsUntil(done: Promise<unknown>): void {
  const held: Promise<unknown> = done
    .catch(() => undefined)
    .finally(() => {
      if (signOutUnderWay === held) signOutUnderWay = null;
    });
  signOutUnderWay = held;
}

type TermsRequiredListener = () => void;
const termsRequiredListeners = new Set<TermsRequiredListener>();

/**
 * Subscribes to "a newer version of the terms or the privacy policy must be accepted first"
 * (SPEC-010 BR-010-05): any call the BFF forwards that the API answers with 403
 * TERMS_ACCEPTANCE_REQUIRED, made under the current session. This is the one place that notices it,
 * so no screen handles it on its own; `AuthContext` listens and the one re-acceptance dialog opens.
 * Returns the unsubscribe function.
 */
export function onTermsAcceptanceRequired(listener: TermsRequiredListener): () => void {
  termsRequiredListeners.add(listener);
  return () => {
    termsRequiredListeners.delete(listener);
  };
}

type AccountDeactivatedListener = () => void;
const accountDeactivatedListeners = new Set<AccountDeactivatedListener>();

/**
 * Subscribes to "the session was refused because the account was deactivated" (SPEC-009
 * BR-009-20): a 401 UNAUTHENTICATED whose context says so, made under the current session. These
 * listeners replace the "session ended" ones for that answer, so the person is told why instead of
 * being sent to an unexplained sign-in. Returns the unsubscribe function.
 */
export function onAccountDeactivated(listener: AccountDeactivatedListener): () => void {
  accountDeactivatedListeners.add(listener);
  return () => {
    accountDeactivatedListeners.delete(listener);
  };
}

/** Whether an answer refuses a session because its account was deactivated (BR-009-20). */
export async function isDeactivatedRefusal(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  const { code, reason } = await errorOf(response);
  return code === 'UNAUTHENTICATED' && reason === 'ACCOUNT_DEACTIVATED';
}

/** The `code` and `context.reason` of an error answer's JSON body, each null when absent. */
async function errorOf(response: Response): Promise<{ code: unknown; reason: unknown }> {
  try {
    const body: unknown = await response.clone().json();
    if (typeof body !== 'object' || body === null) return { code: null, reason: null };
    const context: unknown = Reflect.get(body, 'context');
    return {
      code: Reflect.get(body, 'code'),
      reason:
        typeof context === 'object' && context !== null ? Reflect.get(context, 'reason') : null,
    };
  } catch {
    return { code: null, reason: null };
  }
}

/**
 * `fetch` against the BFF with the session cookie (`credentials: 'same-origin'`) and an optional
 * JSON body. Resolves with the raw `Response`, so a caller can branch on the status; a 401
 * UNAUTHENTICATED also tells the app the session ended, unless the session changed while the call
 * was in flight (a stale answer, BR-001-18). Rejects only on a network failure.
 */
export async function apiFetch(
  path: string,
  { json, ...init }: ApiRequestInit = {},
): Promise<Response> {
  if (signOutUnderWay && STARTS_SESSION.has(path)) await signOutUnderWay;
  const generation = currentAuthGeneration();
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    ...(json !== undefined
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) }
      : {}),
  });
  if (response.status === 401 || response.status === 403) {
    const { code, reason } = await errorOf(response);
    if (currentAuthGeneration() === generation) {
      if (response.status === 401 && code === 'UNAUTHENTICATED') {
        const deactivated =
          reason === 'ACCOUNT_DEACTIVATED' && accountDeactivatedListeners.size > 0;
        for (const listener of [
          ...(deactivated ? accountDeactivatedListeners : sessionEndedListeners),
        ]) {
          listener();
        }
      }
      if (response.status === 403 && code === 'TERMS_ACCEPTANCE_REQUIRED') {
        for (const listener of [...termsRequiredListeners]) listener();
      }
    }
  }
  return response;
}

/** Like `apiFetch`, but returns the parsed JSON body (`undefined` for a 204) and throws an `ApiError` for a non-2xx answer. */
export async function apiJson<T>(path: string, init?: ApiRequestInit): Promise<T> {
  const response = await apiFetch(path, init);
  if (!response.ok) throw await readApiError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
