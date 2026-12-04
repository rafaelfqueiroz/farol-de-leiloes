// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// On the server (route handlers) Sentry already runs (instrumentation.ts) and keeps each request's
// scope in async context. The mocked captureException records which request it ran in.
const { request, capturedIn } = await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks');
  return { request: new AsyncLocalStorage<string>(), capturedIn: [] as (string | undefined)[] };
});
vi.mock('@/lib/sentry-options', () => ({
  sentryOptions: () => ({ dsn: 'https://public@sentry.example.test/1', enabled: true }),
}));
vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(() => {
    capturedIn.push(request.getStore());
  }),
  getClient: vi.fn(() => ({})),
  init: vi.fn(),
}));

let reportClientError: (typeof import('./report-client-error'))['reportClientError'];

beforeEach(async () => {
  vi.resetModules();
  capturedIn.length = 0;
  ({ reportClientError } = await import('./report-client-error'));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('reportClientError on the server', () => {
  // AR-47: a report belongs to the request that made it. Reports made while the SDK module is
  // first imported must not be sent in the first request's async context (its scope).
  it('captures each report in the request that made it, while the SDK is first imported', async () => {
    request.run('A', () => reportClientError(new Error('a'), { where: 'api/a' }));
    request.run('B', () => reportClientError(new Error('b'), { where: 'api/b' }));

    await vi.waitFor(() => expect(capturedIn).toHaveLength(2));
    expect(capturedIn).toEqual(['A', 'B']);
  });

  it('starts nothing on the server, where instrumentation.ts already started Sentry', async () => {
    const sdk = await import('@sentry/nextjs');

    request.run('A', () => reportClientError(new Error('a'), { where: 'api/a' }));

    await vi.waitFor(() => expect(sdk.captureException).toHaveBeenCalledTimes(1));
    expect(sdk.init).not.toHaveBeenCalled();
  });
});
