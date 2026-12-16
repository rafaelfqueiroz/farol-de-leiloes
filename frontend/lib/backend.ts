// Server-side only (it reads serverEnv(), which throws in the browser).
//
// The Next.js route handlers under app/api are a thin BFF over the backend. This module is the one
// place they reach it from: it builds the URL (AR-42), forwards the backend's answer untouched, and
// answers the two failures the BFF itself can have. The error contract is AR-37/AR-38: every non-2xx
// body is `{ code, context }`, and the browser turns the code into pt-BR text (AR-39). A BFF route
// never rewrites an error body into `{ error }` or `{ message }`.
import { NextRequest, NextResponse } from 'next/server';
import { isStoredCodeSegment } from '@/lib/auction';
import { serverEnv } from '@/lib/env';
import { clientAddressHeaders } from '@/lib/forwarded-for';
import { isObjectId } from '@/lib/object-id';
import { reportClientError } from '@/lib/report-client-error';
import { isTrustedOrigin } from '@/lib/request-origin';
import { sessionTokenOf, setSessionCookie } from '@/lib/session-cookie';

/** The BFF's own error codes. Every other code comes from the backend, verbatim (AR-38). */
export const BFF_ERROR_CODES = {
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  BACKEND_UNAVAILABLE: 'BACKEND_UNAVAILABLE',
} as const;

function bffError(code: keyof typeof BFF_ERROR_CODES, status: number): NextResponse {
  return NextResponse.json({ code, context: {} }, { status });
}

/** 401: the browser sent no session cookie, so there is nothing to forward. */
export function unauthenticated(): NextResponse {
  return bffError('UNAUTHENTICATED', 401);
}

/** 403: a state-changing request that did not come from this site (SC-02). */
export function forbidden(): NextResponse {
  return bffError('FORBIDDEN', 403);
}

/**
 * SC-02: answers 403 FORBIDDEN, before anything else happens, when a state-changing request does
 * not come from this site; null when the request may go on. Every route that changes state or
 * sets the cookie calls it first (`proxyToBackend` does).
 */
export function refuseForeignOrigin(request: NextRequest): NextResponse | null {
  return isTrustedOrigin(request) ? null : forbidden();
}

/** 502: the backend could not be reached, or answered with something that is not an API body. */
export function backendUnavailable(): NextResponse {
  return bffError('BACKEND_UNAVAILABLE', 502);
}

/**
 * Calls the backend. `path` is relative to the backend's `/api` prefix and starts with `/`, so
 * `/auth/login` reaches `${BACKEND_API_URL}/api/auth/login`. Rejects when the backend is
 * unreachable; callers that answer the browser use `proxyToBackend` or catch it themselves.
 */
export function backendFetch(path: string, init?: RequestInit): Promise<Response> {
  if (!path.startsWith('/')) {
    throw new Error('backendFetch: path must start with "/" and be relative to /api');
  }
  return fetch(`${serverEnv().backendUrl}/api${path}`, init);
}

// Statuses that cannot carry a body: `new Response(text, { status: 204 })` throws.
const BODYLESS_STATUSES = new Set([101, 204, 205, 304]);

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Hands the backend's answer to the browser: same status, same JSON body, byte for byte, so
 * `{ code, context }` arrives untouched (AR-38). An error status whose body is not JSON (a gateway's
 * HTML page, an empty 5xx) is not an API answer and becomes BACKEND_UNAVAILABLE.
 */
export async function forwardBackendResponse(res: Response): Promise<NextResponse> {
  if (BODYLESS_STATUSES.has(res.status)) {
    return new NextResponse(null, { status: res.status });
  }

  let text: string;
  try {
    text = await res.text();
  } catch (error: unknown) {
    reportClientError(error, { where: 'backend response body' });
    return backendUnavailable();
  }

  if (isJson(text)) {
    return new NextResponse(text, {
      status: res.status,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (!res.ok) return backendUnavailable();
  const contentType = res.headers.get('content-type');
  return new NextResponse(text === '' ? null : text, {
    status: res.status,
    ...(contentType ? { headers: { 'content-type': contentType } } : {}),
  });
}

/**
 * `proxyToBackend` for a signed-in route about one record. The id goes into the backend path, so
 * only the shape of a real one gets that far (24 hex characters, lib/object-id.ts): anything else
 * is the same NOT_FOUND the backend gives a record that does not exist (AR-14), answered without
 * calling it. `label` is the route with `:id`, so an id never becomes a tag (SC-15).
 */
export async function proxyRecordToBackend(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
  path: (id: string) => string,
  label: string,
): Promise<NextResponse> {
  const refused = refuseForeignOrigin(request);
  if (refused) return notStored(refused);

  const { id } = await params;
  if (!isObjectId(id)) return noSuchRecord();
  return proxyToBackend(request, path(id), { auth: true, label });
}

/**
 * `proxyRecordToBackend` for a signed-in route about one of the account's records named by a
 * property code, which is not a record id (lib/auction.ts). The code is encoded into its own
 * segment; a value that cannot be one is NOT_FOUND without calling the backend (AR-14).
 */
export async function proxyCodeToBackend(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> },
  path: (segment: string) => string,
  label: string,
): Promise<NextResponse> {
  const refused = refuseForeignOrigin(request);
  if (refused) return notStored(refused);

  const { code } = await params;
  if (!isStoredCodeSegment(code)) return noSuchRecord();
  return proxyToBackend(request, path(encodeURIComponent(code)), { auth: true, label });
}

/** 404: what a signed-in route answers for a record that does not exist (AR-14). */
function noSuchRecord(): NextResponse {
  return notStored(NextResponse.json({ code: 'NOT_FOUND', context: {} }, { status: 404 }));
}

/**
 * The pagination query of a list request (AR-35): only `page` and `pageSize` reach the backend,
 * as sent, so the backend alone validates them (a pageSize over 100 is its 400, not the BFF's).
 */
export function pageQuery(request: NextRequest): string {
  const { searchParams } = request.nextUrl;
  const params = new URLSearchParams();
  for (const name of ['page', 'pageSize']) {
    const value = searchParams.get(name);
    if (value) params.set(name, value);
  }
  return params.toString();
}

/**
 * The query of a request that takes only these parameters (SPEC-012: `officeId`, `page`,
 * `pageSize`): each is forwarded as sent, anything else is dropped, and the backend alone
 * validates them. The office is only a CHOICE among the caller's own offices (BR-002-11); the
 * backend answers a stranger's id exactly as a missing one.
 */
export function pickQuery(request: NextRequest, names: readonly string[]): string {
  const { searchParams } = request.nextUrl;
  const params = new URLSearchParams();
  for (const name of names) {
    const value = searchParams.get(name);
    if (value) params.set(name, value);
  }
  return params.toString();
}

/**
 * The query of a public search request (SPEC-005): `single` names are forwarded with the first
 * value, `list` names with EVERY value, as repeated keys (`city=A&city=B`, read with `getAll`).
 * Anything else is dropped; the backend alone validates what is forwarded.
 */
export function listQuery(
  request: NextRequest,
  { single = [], list = [] }: { single?: readonly string[]; list?: readonly string[] },
): string {
  const { searchParams } = request.nextUrl;
  const params = new URLSearchParams();
  for (const name of single) {
    const value = searchParams.get(name);
    if (value) params.set(name, value);
  }
  for (const name of list) {
    for (const value of searchParams.getAll(name)) {
      if (value) params.append(name, value);
    }
  }
  return params.toString();
}

/** `/reminders/64b7f0…/x` → `api/reminders/:id/x`: the path without anything that identifies a record. */
export function routeLabelOf(path: string): string {
  const fixed = path
    .split('/')
    .map((segment) => (/\d/.test(segment) ? ':id' : segment))
    .join('/');
  return `api${fixed}`;
}

interface ProxyOptions {
  /** The route needs a signed-in caller: answer 401 UNAUTHENTICATED here when there is no cookie. */
  auth?: boolean;
  /** Query string for the backend call, without the leading `?`. */
  query?: string;
  /**
   * The fixed name the route reports its failures under (Sentry `where`, SC-15). A route with a
   * dynamic segment passes one with the segment as `:name`, so an id never becomes a tag. Without it
   * the label is the path with every segment that holds a digit replaced by `:id`.
   */
  label?: string;
  /**
   * The route signs the caller in (login, register, the Google exchange and complete): an `accessToken` in the
   * backend's answer becomes the session cookie and is removed from the body (SC-02).
   */
  startsSession?: boolean;
}

/** The body the browser gets once the token has moved into the cookie; the status is the backend's. */
async function startSession(res: Response): Promise<NextResponse> {
  let body: unknown = null;
  try {
    body = await res.clone().json();
  } catch {
    // not JSON: forwardBackendResponse decides what the browser gets
  }
  const token = typeof body === 'object' && body !== null ? Reflect.get(body, 'accessToken') : null;
  if (!res.ok || typeof token !== 'string' || token === '') return forwardBackendResponse(res);

  const rest = Object.fromEntries(
    Object.entries(body as Record<string, unknown>).filter(([name]) => name !== 'accessToken'),
  );
  const response = NextResponse.json(rest, { status: res.status });
  setSessionCookie(response, token);
  return response;
}

/**
 * An answer about an account is never stored, by the browser or by anything between (SC-02, SC-15).
 */
export function notStored(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/**
 * Forwards a BFF request to the backend and returns the backend's answer. Every answer of a
 * signed-in route, and of one that starts the session, carries `Cache-Control: no-store`, whatever
 * its status; a public route's answer is left to its own caching. The method and the raw
 * body are passed through, so the backend alone validates them and answers with its own code.
 *
 * SC-02: a state-changing request from another origin is refused first (403 FORBIDDEN). On a
 * signed-in route the BFF builds `Authorization: Bearer` from the session cookie; the browser's
 * own `Authorization` header is never read or forwarded. The only headers that reach the backend
 * are that `Authorization`, `Content-Type` and the validated `X-Forwarded-For` chain (the
 * caller's address for the per-origin limits, SC-04; lib/forwarded-for.ts): no cookies, no other
 * headers. A 401 never clears the cookie: this BFF is stateless, so it cannot know which cookie
 * the browser holds now, and a slow 401 for an old session would wipe the cookie of a newer
 * sign-in (BR-001-18). The dead cookie is httpOnly and harmless (the backend refuses it, the next
 * sign-in overwrites it); only `POST /api/auth/logout` clears it.
 *
 * SC-15: the only thing logged is the route label, the error name and its message; never a body,
 * a header or a token.
 */
export async function proxyToBackend(
  request: NextRequest,
  path: string,
  options: ProxyOptions = {},
): Promise<NextResponse> {
  const response = await forwardRequest(request, path, options);
  return options.auth || options.startsSession ? notStored(response) : response;
}

async function forwardRequest(
  request: NextRequest,
  path: string,
  { auth = false, query, startsSession = false, label }: ProxyOptions,
): Promise<NextResponse> {
  const refused = refuseForeignOrigin(request);
  if (refused) return refused;

  const headers: Record<string, string> = { ...clientAddressHeaders(request) };
  const token = auth ? sessionTokenOf(request) : null;
  if (auth) {
    if (!token) return unauthenticated();
    headers.Authorization = `Bearer ${token}`;
  }

  const body = request.method === 'GET' || request.method === 'DELETE' ? '' : await request.text();
  if (body !== '') headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await backendFetch(query ? `${path}?${query}` : path, {
      method: request.method,
      headers,
      ...(body !== '' ? { body } : {}),
    });
  } catch (error: unknown) {
    reportClientError(error, { where: `${label ?? routeLabelOf(path)} ${request.method}` });
    return backendUnavailable();
  }

  return startsSession ? startSession(res) : forwardBackendResponse(res);
}
