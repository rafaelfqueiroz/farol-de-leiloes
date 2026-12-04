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
// In the browser, reports made while it loads wait in a short queue, and a failed load is not
// retried. A page with no error never fetches it.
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

const LEFT_OUT_INTEGRATIONS = new Set(['GlobalHandlers', 'BrowserSession']);

// Error events Sentry drops by default (`@sentry/core` integrations/eventFilters.js, matched on the
// message when there is no error object): fetching the SDK for them would cost the page about
// 80 kB, maybe during its first load, for nothing.
const DROPPED_BY_SENTRY = [
  /^Script error\.?$/,
  /^Javascript error: Script error\.? on line 0$/,
  /^ResizeObserver loop completed with undelivered notifications.$/,
];

let sdk: Sdk | null = null;
let loading = false;
let failed = false;
const pending: [unknown, Hint][] = [];

function startInBrowser(sdkModule: Sdk): void {
  sdkModule.init({
    ...sentryOptions(),
    // reportUncaughtErrors already listens for uncaught errors from the first paint: Sentry's own
    // handlers would report each one twice. Release-health sessions would start at the first error
    // and so count only the pages that failed: they are left out too.
    integrations: (defaults) =>
      defaults.filter((integration) => !LEFT_OUT_INTEGRATIONS.has(integration.name)),
  });
}

async function load(): Promise<void> {
  try {
    const sdkModule = await import('@sentry/nextjs');
    if (!sdkModule.getClient()) startInBrowser(sdkModule);
    sdk = sdkModule;
    for (const [error, hint] of pending.splice(0)) sdkModule.captureException(error, hint);
  } catch {
    // SPEC-003 #145: the chunk did not load (offline, or a deploy removed it). These reports are
    // lost, and so are the page's later ones: `loading` stays true, so the chunk is never fetched
    // again (an error loop would fetch it on every error), and `failed` keeps later reports from
    // waiting in a queue nothing will send.
    pending.length = 0;
    failed = true;
  }
}

// AR-47: on the server each request keeps its Sentry scope in async context. Every report waits
// on the import from its own call, so it is captured in the request that made it, never in the
// context of the request that started the import.
let serverImport: Promise<Sdk> | null = null;

function sendOnServer(error: unknown, hint: Hint): void {
  serverImport ??= import('@sentry/nextjs');
  serverImport.then(
    (sdkModule) => {
      sdk = sdkModule;
      sdkModule.captureException(error, hint);
    },
    () => undefined,
  );
}

function send(error: unknown, hint: Hint): void {
  if (sdk) {
    sdk.captureException(error, hint);
    return;
  }
  if (typeof window === 'undefined') {
    sendOnServer(error, hint);
    return;
  }
  // Without a DSN the SDK would drop the report: the browser does not fetch it for nothing.
  if (failed || !sentryOptions().enabled) return;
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
    if (!error && DROPPED_BY_SENTRY.some((pattern) => pattern.test(message))) return;
    send(error ?? message, { mechanism: { type: 'onerror', handled: false } });
  });
  target.addEventListener('unhandledrejection', (event) => {
    send((event as PromiseRejectionEvent).reason, {
      mechanism: { type: 'onunhandledrejection', handled: false },
    });
  });
}
