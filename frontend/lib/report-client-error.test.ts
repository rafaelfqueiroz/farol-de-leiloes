import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The SDK and its options are mocked: the module under test decides when the SDK is imported,
// started and called. `enabled` stands for "a DSN is set" (lib/sentry-options.ts).
const sentryEnabled = { value: true };
vi.mock('@/lib/sentry-options', () => ({
  sentryOptions: () => ({
    dsn: 'https://public@sentry.example.test/1',
    enabled: sentryEnabled.value,
  }),
}));
vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  getClient: vi.fn(() => undefined),
  init: vi.fn(),
}));

type Module = typeof import('./report-client-error');
type Sdk = typeof import('@sentry/nextjs');

let reportClientError: Module['reportClientError'];
let reportUncaughtErrors: Module['reportUncaughtErrors'];
let sdk: Sdk;

// Each test starts with the SDK not yet loaded: a fresh copy of the module and of the mocks.
beforeEach(async () => {
  vi.resetModules();
  sentryEnabled.value = true;
  ({ reportClientError, reportUncaughtErrors } = await import('./report-client-error'));
  sdk = await import('@sentry/nextjs');
});

afterEach(() => {
  vi.clearAllMocks();
});

async function lastReport() {
  await vi.dynamicImportSettled();
  const [error, hint] = vi.mocked(sdk.captureException).mock.calls.at(-1) ?? [];
  return { error: error as Error, hint };
}

describe('reportClientError', () => {
  it('reports the error name and message with the where label as a tag', async () => {
    reportClientError(new TypeError('Failed to fetch'), { where: 'FavoritesContext.load' });

    const { error, hint } = await lastReport();
    expect(error.name).toBe('TypeError');
    expect(error.message).toBe('Failed to fetch');
    expect(hint).toEqual({ tags: { where: 'FavoritesContext.load' } });
  });

  it('does not report the stack, the cause or anything else attached to the error', async () => {
    const original = new Error('boom', { cause: { token: 'secret-token-value' } });
    Object.assign(original, { payload: { email: 'someone@example.test' } });

    reportClientError(original, { where: 'api/auth/login POST' });

    const { error } = await lastReport();
    expect(error).not.toBe(original);
    expect(error.cause).toBeUndefined();
    expect(error.stack).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('someone@example.test');
    expect(JSON.stringify(error)).not.toContain('secret-token-value');
  });

  it('labels the report "unknown" when no context is given', async () => {
    reportClientError(new Error('x'));

    expect((await lastReport()).hint).toEqual({ tags: { where: 'unknown' } });
  });

  it('keeps a thrown string, which carries no stack', async () => {
    reportClientError('plain failure', { where: 'somewhere' });

    const { error } = await lastReport();
    expect(error.name).toBe('NonError');
    expect(error.message).toBe('plain failure');
  });

  it('reports a thrown object without echoing its contents', async () => {
    reportClientError({ email: 'someone@example.test' }, { where: 'somewhere' });

    const { error } = await lastReport();
    expect(error.message).toBe('');
    expect(JSON.stringify(error)).not.toContain('someone@example.test');
  });

  it('survives null and undefined', async () => {
    reportClientError(null, { where: 'a' });
    reportClientError(undefined, { where: 'b' });
    await vi.dynamicImportSettled();

    expect(sdk.captureException).toHaveBeenCalledTimes(2);
  });
});

// SPEC-003 #145: the SDK is about 80 kB gzipped; it stays out of the pages' first load and is
// fetched on the first error, so a page without errors never pays for it.
describe('loading Sentry on demand', () => {
  it('loads and starts nothing until something is reported', async () => {
    await vi.dynamicImportSettled();

    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
  });

  it('starts Sentry in the browser on the first report with the shared options, once', async () => {
    reportClientError(new Error('first'), { where: 'a' });
    await vi.dynamicImportSettled();
    reportClientError(new Error('second'), { where: 'b' });

    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sdk.init).mock.calls[0]?.[0]).toMatchObject({
      dsn: 'https://public@sentry.example.test/1',
      enabled: true,
    });
    expect(sdk.captureException).toHaveBeenCalledTimes(2);
  });

  it("leaves out Sentry's own global handlers, which reportUncaughtErrors replaces", async () => {
    reportClientError(new Error('x'), { where: 'a' });
    await vi.dynamicImportSettled();

    const { integrations } = vi.mocked(sdk.init).mock.calls[0]?.[0] as {
      integrations: (defaults: { name: string }[]) => { name: string }[];
    };
    const kept = integrations([{ name: 'GlobalHandlers' }, { name: 'Dedupe' }]);
    expect(kept.map((integration) => integration.name)).toEqual(['Dedupe']);
  });

  it('does not start Sentry again where it already runs (the server, instrumentation.ts)', async () => {
    vi.mocked(sdk.getClient).mockReturnValue({} as ReturnType<Sdk['getClient']>);

    reportClientError(new Error('x'), { where: 'a' });
    await vi.dynamicImportSettled();

    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.captureException).toHaveBeenCalledTimes(1);
  });

  it('sends what was reported while it loaded, in order', async () => {
    reportClientError(new Error('one'), { where: 'a' });
    reportClientError(new Error('two'), { where: 'b' });
    expect(sdk.captureException).not.toHaveBeenCalled();
    await vi.dynamicImportSettled();

    const messages = vi.mocked(sdk.captureException).mock.calls.map(([e]) => (e as Error).message);
    expect(messages).toEqual(['one', 'two']);
  });

  it('keeps at most 20 reports while it loads', async () => {
    for (let n = 0; n < 25; n += 1) reportClientError(new Error(`e${n}`), { where: 'loop' });
    await vi.dynamicImportSettled();

    expect(sdk.captureException).toHaveBeenCalledTimes(20);
  });

  it('loads nothing in the browser when Sentry is off (no DSN): reports are dropped', async () => {
    sentryEnabled.value = false;

    reportClientError(new Error('x'), { where: 'a' });
    await vi.dynamicImportSettled();

    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
  });

  // AR-47: reporting must not cost the app requests of its own. When the SDK chunk fails to load
  // (offline, or a deploy removed it), an error loop must not fetch it again on every error.
  it('does not fetch the SDK again after it failed to load: later reports are dropped', async () => {
    let importCount = 0;
    vi.resetModules();
    vi.doMock('@sentry/nextjs', () => {
      importCount += 1;
      throw new Error('chunk failed to load');
    });
    try {
      const fresh = await import('./report-client-error');

      for (let n = 0; n < 5; n += 1) {
        fresh.reportClientError(new Error(`e${n}`), { where: 'loop' });
        await vi.dynamicImportSettled();
      }

      expect(importCount).toBe(1);
    } finally {
      vi.doMock('@sentry/nextjs', () => ({
        captureException: vi.fn(),
        getClient: vi.fn(() => undefined),
        init: vi.fn(),
      }));
    }
  });
});

describe('reportUncaughtErrors', () => {
  let target: EventTarget;
  beforeEach(() => {
    target = new EventTarget();
    reportUncaughtErrors(target);
  });

  it('reports an uncaught error as unhandled, as Sentry itself would', async () => {
    const error = new RangeError('bad');
    target.dispatchEvent(Object.assign(new Event('error'), { error }));

    const report = await lastReport();
    expect(report.error).toBe(error);
    expect(report.hint).toEqual({ mechanism: { type: 'onerror', handled: false } });
  });

  it('reports an unhandled promise rejection', async () => {
    const reason = new Error('rejected');
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));

    const report = await lastReport();
    expect(report.error).toBe(reason);
    expect(report.hint).toEqual({ mechanism: { type: 'onunhandledrejection', handled: false } });
  });

  it('reports the message of an error event that carries no error object', async () => {
    target.dispatchEvent(
      Object.assign(new Event('error'), { error: null, message: 'Script error.' }),
    );

    expect((await lastReport()).error).toBe('Script error.');
  });
});
