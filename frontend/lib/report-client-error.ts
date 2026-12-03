// DV-11: the frontend never logs ad hoc. Every handled error goes through this one function, so
// that error reporting is a change to this file alone. AR-47: it reports to Sentry, which is
// inert without a DSN and scrubs every event (lib/sentry-scrubber.ts).
//
// SC-15: no personal data in logs or error reports. Callers pass the error and a `where` label
// (a route or component name), never user input, headers, tokens or response bodies. Only the
// error's name and message are reported: never its stack, `cause` or any attached payload.
//
// SPEC-003 BR-003-06/07 (#145): the Sentry SDK is about 80 kB gzipped, more than any page's own
// code, so it is not in any page's first load. It is imported on the first report: in the browser
// it is started then (with the shared options), on the server it already runs (instrumentation.ts).
// Reports made while it loads wait in a short queue. A page with no error never fetches it.
// test/structural/critical-path-imports.test.ts keeps every static import of it out of the pages.
import type * as Sentry from '@sentry/nextjs';
import { sentryOptions } from '@/lib/sentry-options';

export interface ClientErrorContext {
  /** Where the error was handled, e.g. `api/auth/login POST` or `FavoritesContext.toggle`. */
  where: string;
}

type Sdk = Pick<typeof Sentry, 'captureException' | 'getClient' | 'init'>;
type Hint = Parameters<typeof Sentry.captureException>[1];

/** Reports waiting for the SDK; beyond this many the rest are dropped (a burst says enough). */
const MAX_PENDING = 20;

let sdk: Sdk | null = null;
let loading = false;
const pending: [unknown, Hint][] = [];

function startInBrowser(sdkModule: Sdk): void {
  sdkModule.init({
    ...sentryOptions(),
    // reportUncaughtErrors already listens for uncaught errors from the first paint: Sentry's own
    // handlers would report each one twice.
    integrations: (defaults) =>
      defaults.filter((integration) => integration.name !== 'GlobalHandlers'),
  });
}

async function load(): Promise<void> {
  try {
    const sdkModule = await import('@sentry/nextjs');
    if (typeof window !== 'undefined' && !sdkModule.getClient()) startInBrowser(sdkModule);
    sdk = sdkModule;
    for (const [error, hint] of pending.splice(0)) sdkModule.captureException(error, hint);
  } catch {
    // the chunk did not load (offline, a new deploy): these reports are lost, the next one retries
    pending.length = 0;
    loading = false;
  }
}

function send(error: unknown, hint: Hint): void {
  if (sdk) {
    sdk.captureException(error, hint);
    return;
  }
  // Without a DSN the SDK would drop the report: the browser does not fetch it for nothing.
  if (typeof window !== 'undefined' && !sentryOptions().enabled) return;
  if (pending.length < MAX_PENDING) pending.push([error, hint]);
  if (!loading) {
    loading = true;
    void load();
  }
}

function describe(error: unknown): { name: string; message: string } {
  if (error instanceof Error) return { name: error.name, message: error.message };
  return { name: 'NonError', message: typeof error === 'string' ? error : '' };
}

export function reportClientError(error: unknown, context?: ClientErrorContext): void {
  const { name, message } = describe(error);
  const where = context?.where ?? 'unknown';
  // A fresh Error carries only the name and message; the original stack, cause and extra
  // properties stay behind. `where` is a tag, a fixed label rather than user data.
  const sanitized = new Error(message);
  sanitized.name = name;
  delete sanitized.stack;
  send(sanitized, { tags: { where } });
}

/**
 * Uncaught errors and unhandled rejections, reported as Sentry's own global handlers report them
 * (the error as thrown, scrubbed by `beforeSend`, marked unhandled). instrumentation-client.ts
 * listens on `window` before hydration, so an error in the first second is not lost while the SDK
 * is not loaded.
 */
export function reportUncaughtErrors(target: EventTarget): void {
  target.addEventListener('error', (event) => {
    const { error, message } = event as ErrorEvent;
    send(error ?? message, { mechanism: { type: 'onerror', handled: false } });
  });
  target.addEventListener('unhandledrejection', (event) => {
    send((event as PromiseRejectionEvent).reason, {
      mechanism: { type: 'onunhandledrejection', handled: false },
    });
  });
}
