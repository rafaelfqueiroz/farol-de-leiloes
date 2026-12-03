// AR-42: this is the only file in the frontend that reads `process.env`; everything else imports
// `publicEnv` or `serverEnv()`. AR-44: every key below is listed, with a comment, in
// `frontend/.env.example` (test/structural/env-example.test.ts keeps the two in step).
// SPEC-003 #145: `zod/mini`, the tree-shakable form of the same checks: this module runs in every
// page's first load (test/structural/critical-path-imports.test.ts).
import { z } from 'zod/mini';

// An empty string is "not set": `KEY=` in a .env file must fall back to the default, not fail.
const emptyIsUnset = z.transform((value: unknown) => (value === '' ? undefined : value));
// `zod/mini` loads no locale, so its default message is "Invalid input": the operator reading a
// failed boot is told what the value should be.
const url = () => z.url({ error: 'Invalid URL' });
const optionalUrl = z.pipe(emptyIsUnset, z.optional(url()));
const urlWithDefault = (fallback: string) => z.pipe(emptyIsUnset, z._default(url(), fallback));

// `https://host/` and `https://host` must build the same request URLs.
const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, '');

// Browser-visible values. Non-secret by definition (anything `NEXT_PUBLIC_*` ships in the bundle),
// so a default is safe and lets `next build` run in CI with no environment at all.
export const publicEnvSchema = z.object({
  NEXT_PUBLIC_AUCTIONS_API_URL: z.pipe(
    urlWithDefault('http://localhost:3000'),
    z.transform(withoutTrailingSlash),
  ),
  NEXT_PUBLIC_SITE_URL: z.pipe(
    urlWithDefault('https://faroldosleiloes.com.br'),
    z.transform(withoutTrailingSlash),
  ),
  // AR-47: a Sentry DSN is public by design (SC-16). Unset, Sentry is inert.
  NEXT_PUBLIC_SENTRY_DSN: optionalUrl,
});

// Server-only values. Never `NEXT_PUBLIC_*`, and never read from a client component.
export const serverEnvSchema = z.object({
  // Where the Next.js server reaches the backend (BFF routes, SSR, sitemap). Falls back to the
  // public URL so a deploy that only set NEXT_PUBLIC_AUCTIONS_API_URL keeps working; set it
  // separately when the server reaches the backend by a private address.
  BACKEND_API_URL: z.pipe(
    optionalUrl,
    z.transform((url) => url && withoutTrailingSlash(url)),
  ),
});

export type PublicEnv = {
  /** Backend origin the browser calls, without a trailing slash and without `/api`. */
  apiUrl: string;
  /** Canonical site origin, for metadata, the sitemap and robots. */
  siteUrl: string;
  /** Sentry DSN; `undefined` keeps error reporting off (AR-47). */
  sentryDsn: string | undefined;
};
export type ServerEnv = {
  /** Backend origin for server-side calls, without a trailing slash and without `/api`. */
  backendUrl: string;
};

export function parsePublicEnv(raw: Record<string, string | undefined>): PublicEnv {
  const parsed = publicEnvSchema.parse(raw);
  return {
    apiUrl: parsed.NEXT_PUBLIC_AUCTIONS_API_URL,
    siteUrl: parsed.NEXT_PUBLIC_SITE_URL,
    sentryDsn: parsed.NEXT_PUBLIC_SENTRY_DSN,
  };
}

export function parseServerEnv(raw: Record<string, string | undefined>): ServerEnv {
  const parsed = serverEnvSchema.parse(raw);
  return { backendUrl: parsed.BACKEND_API_URL ?? parsePublicEnv(raw).apiUrl };
}

// Each `NEXT_PUBLIC_*` is a literal property access: Next.js inlines them at build time and
// cannot do so for `process.env[name]` or a spread of `process.env`.
export const publicEnv: PublicEnv = parsePublicEnv({
  NEXT_PUBLIC_AUCTIONS_API_URL: process.env.NEXT_PUBLIC_AUCTIONS_API_URL,
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
});

// Lazy so that importing this module from a shared file never touches server-only values, and so
// that reading one from the browser fails loudly instead of yielding `undefined`.
export function serverEnv(): ServerEnv {
  if (typeof window !== 'undefined') {
    throw new Error('serverEnv() was called in the browser (AR-42)');
  }
  return parseServerEnv({
    BACKEND_API_URL: process.env.BACKEND_API_URL,
    NEXT_PUBLIC_AUCTIONS_API_URL: process.env.NEXT_PUBLIC_AUCTIONS_API_URL,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  });
}

// TS-07: external services stay inert under test. NODE_ENV is set by Next.js and Vitest, not by
// configuration, so it is not part of the documented schema.
export const isTestRuntime: boolean = process.env.NODE_ENV === 'test';

// SC-02: the session cookie is `Secure` (and so can be `__Host-` prefixed) only in production; plain
// http local development could not set it otherwise. A function, not a constant, so a test can
// switch the runtime with `vi.stubEnv` after the module is loaded.
export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}

// SC-17: Next's development diagnostics need eval. Keep the strict policy report-only
// there instead of weakening the production policy with unsafe-eval.
export const cspHeaderName: 'Content-Security-Policy' | 'Content-Security-Policy-Report-Only' =
  process.env.NODE_ENV === 'development'
    ? 'Content-Security-Policy-Report-Only'
    : 'Content-Security-Policy';
