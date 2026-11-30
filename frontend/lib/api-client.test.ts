import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api-error';
import {
  apiFetch,
  apiJson,
  bumpAuthGeneration,
  currentAuthGeneration,
  holdSignInsUntil,
  isDeactivatedRefusal,
  onAccountDeactivated,
  onSessionEnded,
  onTermsAcceptanceRequired,
} from './api-client';

// SC-02: browser code calls the same-origin BFF with the session cookie and never builds an
// Authorization header; a 401 UNAUTHENTICATED is the one global "session ended" signal.
const fetchMock = vi.fn();

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('apiFetch', () => {
  it('sends the cookie with a same-origin request and no Authorization header', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(answer({}));

    await apiFetch('/api/auth/me');

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', { credentials: 'same-origin' });
  });

  it('serialises `json` as the body with its content type', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(answer({}));

    await apiFetch('/api/favorites', { method: 'POST', json: { code: 'A1' } });

    expect(fetchMock).toHaveBeenCalledWith('/api/favorites', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{"code":"A1"}',
    });
  });

  it('returns the raw response so a caller can branch on its status', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(answer({ code: 'NOT_FOUND', context: {} }, 404));

    const response = await apiFetch('/api/x');

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: 'NOT_FOUND', context: {} });
  });

  it('tells the app the session ended on a 401 UNAUTHENTICATED, and still returns the body', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(answer({ code: 'UNAUTHENTICATED', context: {} }, 401));
    const ended = vi.fn();
    const unsubscribe = onSessionEnded(ended);

    const response = await apiFetch('/api/favorites');

    expect(ended).toHaveBeenCalledTimes(1);
    expect(await response.json()).toEqual({ code: 'UNAUTHENTICATED', context: {} });
    unsubscribe();
  });

  it('does not treat another 401 as a dead session (wrong password)', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(answer({ code: 'INVALID_CREDENTIALS', context: {} }, 401));
    const ended = vi.fn();
    const unsubscribe = onSessionEnded(ended);

    await apiFetch('/api/auth/login', { method: 'POST', json: {} });

    expect(ended).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('does not treat a 401 whose body is not an API body as a dead session', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(new Response('<html>', { status: 401 }));
    const ended = vi.fn();
    const unsubscribe = onSessionEnded(ended);

    await apiFetch('/api/x');

    expect(ended).not.toHaveBeenCalled();
    unsubscribe();
  });

  describe('SPEC-010 BR-010-05: TERMS_ACCEPTANCE_REQUIRED, the one place that notices it', () => {
    const refused = () =>
      answer({ code: 'TERMS_ACCEPTANCE_REQUIRED', context: { documents: ['terms'] } }, 403);

    it('tells the app on a 403 TERMS_ACCEPTANCE_REQUIRED, and still returns the body to the caller', async () => {
      vi.stubGlobal('fetch', fetchMock);
      fetchMock.mockResolvedValue(refused());
      const required = vi.fn();
      const ended = vi.fn();
      const unsubscribe = onTermsAcceptanceRequired(required);
      const endedUnsubscribe = onSessionEnded(ended);

      const response = await apiFetch('/api/favorites');

      expect(required).toHaveBeenCalledTimes(1);
      expect(ended).not.toHaveBeenCalled();
      expect((await response.json()).code).toBe('TERMS_ACCEPTANCE_REQUIRED');
      unsubscribe();
      endedUnsubscribe();
    });

    it.each([
      ['another 403', answer({ code: 'FORBIDDEN', context: {} }, 403)],
      ['a 403 that is not an API body', new Response('<html>', { status: 403 })],
      [
        'the code under another status',
        answer({ code: 'TERMS_ACCEPTANCE_REQUIRED', context: {} }, 400),
      ],
    ])('does not open the dialog for %s', async (_label, response) => {
      vi.stubGlobal('fetch', fetchMock);
      fetchMock.mockResolvedValue(response);
      const required = vi.fn();
      const unsubscribe = onTermsAcceptanceRequired(required);

      await apiFetch('/api/x');

      expect(required).not.toHaveBeenCalled();
      unsubscribe();
    });

    it('ignores an answer that belongs to an older session (BR-001-18)', async () => {
      vi.stubGlobal('fetch', fetchMock);
      let release: (value: Response) => void = () => undefined;
      fetchMock.mockReturnValue(new Promise<Response>((resolve) => (release = resolve)));
      const required = vi.fn();
      const unsubscribe = onTermsAcceptanceRequired(required);

      const pending = apiFetch('/api/favorites');
      bumpAuthGeneration(); // the session changed while the call was in flight
      release(refused());
      await pending;

      expect(required).not.toHaveBeenCalled();
      unsubscribe();
    });

    it('stops notifying a listener once it unsubscribed', async () => {
      vi.stubGlobal('fetch', fetchMock);
      fetchMock.mockImplementation(async () => refused());
      const required = vi.fn();
      onTermsAcceptanceRequired(required)();

      await apiFetch('/api/x');

      expect(required).not.toHaveBeenCalled();
    });
  });

  it('stops notifying a listener once it unsubscribed', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async () => answer({ code: 'UNAUTHENTICATED', context: {} }, 401));
    const ended = vi.fn();
    onSessionEnded(ended)();

    await apiFetch('/api/x');

    expect(ended).not.toHaveBeenCalled();
  });

  it('lets a network failure reject to the caller', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(apiFetch('/api/x')).rejects.toThrow('Failed to fetch');
  });
});

describe('the auth generation (BR-001-18)', () => {
  it('counts the session changes it is told about', () => {
    const before = currentAuthGeneration();

    bumpAuthGeneration();

    expect(currentAuthGeneration()).toBe(before + 1);
  });

  it('ignores a 401 UNAUTHENTICATED whose request started under an older generation, and still returns it', async () => {
    let release!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve))),
    );
    const ended = vi.fn();
    const unsubscribe = onSessionEnded(ended);

    const call = apiFetch('/api/favorites');
    bumpAuthGeneration(); // a sign-in happened while the call was in flight
    release(answer({ code: 'UNAUTHENTICATED', context: {} }, 401));
    const response = await call;

    expect(ended).not.toHaveBeenCalled();
    expect(response.status).toBe(401);
    unsubscribe();
  });

  it('notifies for a 401 UNAUTHENTICATED whose request started under the current generation', async () => {
    let release!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve))),
    );
    const ended = vi.fn();
    const unsubscribe = onSessionEnded(ended);
    bumpAuthGeneration();

    const call = apiFetch('/api/favorites');
    release(answer({ code: 'UNAUTHENTICATED', context: {} }, 401));
    await call;

    expect(ended).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});

describe('apiJson', () => {
  it('returns the parsed body of a success', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(answer({ url: 'https://pay.example' }));
    expect(await apiJson<{ url: string }>('/api/x')).toEqual({ url: 'https://pay.example' });
  });

  it('returns undefined for a 204', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    expect(await apiJson('/api/x', { method: 'DELETE' })).toBeUndefined();
  });

  it('throws the ApiError of a failure, with its code, context and status (AR-38)', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(answer({ code: 'PLAN_LIMIT_REACHED', context: { limit: 5 } }, 403));

    const error = await apiJson('/api/x').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'PLAN_LIMIT_REACHED', context: { limit: 5 }, status: 403 });
  });

  it('throws UNKNOWN for a failure that is not an API body', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(new Response('<html>', { status: 500 }));
    await expect(apiJson('/api/x')).rejects.toMatchObject({ code: 'UNKNOWN', status: 500 });
  });
});

describe('SPEC-009 BR-009-20: a session refused because the account was deactivated', () => {
  const refusal = () =>
    answer({ code: 'UNAUTHENTICATED', context: { reason: 'ACCOUNT_DEACTIVATED' } }, 401);

  async function heard(response: Response, { subscribe = true } = {}) {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(response);
    const ended = vi.fn();
    const deactivated = vi.fn();
    const stop = [onSessionEnded(ended), ...(subscribe ? [onAccountDeactivated(deactivated)] : [])];
    await apiFetch('/api/favorites/codes');
    for (const unsubscribe of stop) unsubscribe();
    return { ended: ended.mock.calls.length, deactivated: deactivated.mock.calls.length };
  }

  it('tells the deactivation listeners, and not that the session merely ended', async () => {
    expect(await heard(refusal())).toEqual({ ended: 0, deactivated: 1 });
  });

  it('is a session that ended when nobody listens for the deactivation', async () => {
    expect(await heard(refusal(), { subscribe: false })).toEqual({ ended: 1, deactivated: 0 });
  });

  it('any other dead session stays "session ended"', async () => {
    expect(await heard(answer({ code: 'UNAUTHENTICATED', context: {} }, 401))).toEqual({
      ended: 1,
      deactivated: 0,
    });
  });

  it('the refused PASSWORD sign-in (403 ACCOUNT_DEACTIVATED) is neither', async () => {
    expect(await heard(answer({ code: 'ACCOUNT_DEACTIVATED', context: {} }, 403))).toEqual({
      ended: 0,
      deactivated: 0,
    });
  });

  it('ignores the refusal of a request made under an older session (BR-001-18)', async () => {
    vi.stubGlobal('fetch', fetchMock);
    const deactivated = vi.fn();
    const stop = onAccountDeactivated(deactivated);
    fetchMock.mockImplementation(async () => {
      bumpAuthGeneration();
      return refusal();
    });

    await apiFetch('/api/auth/me');
    stop();

    expect(deactivated).not.toHaveBeenCalled();
  });
});

describe('SC-02: a sign-out under way holds the calls that start a session', () => {
  it.each([
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/google/exchange',
    '/api/auth/google/complete',
  ])('%s waits for it; other calls do not', async (path) => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async () => answer({}));
    let finish!: () => void;
    holdSignInsUntil(new Promise<void>((resolve) => (finish = resolve)));

    const held = apiFetch(path, { method: 'POST' });
    await apiFetch('/api/auth/me');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/auth/me']);
    finish();
    await held;

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/auth/me', path]);
  });

  it('lets them through again once it is over, also when it failed', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async () => answer({}));
    holdSignInsUntil(Promise.reject(new Error('down')));

    await apiFetch('/api/auth/login', { method: 'POST' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('isDeactivatedRefusal (BR-009-20)', () => {
  const reason = { reason: 'ACCOUNT_DEACTIVATED' };

  it.each([
    [401, { code: 'UNAUTHENTICATED', context: reason }, true],
    [401, { code: 'UNAUTHENTICATED', context: {} }, false],
    [403, { code: 'UNAUTHENTICATED', context: reason }, false],
    [200, {}, false],
  ])('%d %j is %s', async (status, body, expected) => {
    expect(await isDeactivatedRefusal(answer(body, status))).toBe(expected);
  });
});
