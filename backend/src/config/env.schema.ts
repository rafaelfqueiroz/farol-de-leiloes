// AR-41: the one description of the backend's environment, validated at boot. Pure (no Nest, no
// process.env) so the structural test can compare it with .env.example (AR-44).
//
// Every secret and integration value is required in every environment: there is no default and
// no "only in production" exception, so a missing value stops the boot instead of degrading
// silently (AR-41, SC-16). Non-secret tunables (port, flags, schedules, model names) have defaults.
// Flags use z.stringbool(), which reads "false" as false (z.coerce.boolean would read it as true).
import { z } from 'zod';
import { isCalendarDate } from '../common/domain/business-day.js';

/** What a search or options query may run, in ms, when SEARCH_MAX_TIME_MS is not set (one source). */
export const DEFAULT_SEARCH_MAX_TIME_MS = 5_000;

const required = z.string().min(1);
// A key material of at least 256 bits. The message never echoes the value (SC-16).
const signingKey = z
  .string()
  .refine((value) => Buffer.byteLength(value, 'utf8') >= 32, 'must be at least 32 bytes');
const url = z.url();
const flag = z.stringbool();
const positiveInt = z.coerce.number().int().positive();

// SPEC-004 BR-004-31: `2026-12-25,2027-01-01` -> a sorted, de-duplicated list. Every entry must be a
// real YYYY-MM-DD day; the error names the position, never the value (SC-16).
const holidayList = z
  .string()
  .transform((raw) =>
    raw
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ''),
  )
  .superRefine((entries, ctx) => {
    for (const [index, entry] of entries.entries()) {
      if (!isCalendarDate(entry)) {
        ctx.addIssue({
          code: 'custom',
          message: `entry ${index + 1} is not a real YYYY-MM-DD date (comma-separated list)`,
        });
      }
    }
  })
  .transform((entries) => [...new Set(entries)].sort());

// SPEC-004 BR-004-01..03: a Brasília time of day, `HH:mm` (24 h). It stays the string it was
// written as: the validated environment is written back to process.env and validated again by the
// settings factories, so a transform here would have to survive being stringified (the holiday
// list does; minutes would not). BusinessConfig reads it as minutes after midnight. The error never
// echoes the value (SC-16).
const timeOfDay = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a Brasília time of day written HH:mm (00:00-23:59)');

// SPEC-004 / ADR-003: the optional proxy Caixa traffic leaves through. http(s) only: undici's
// ProxyAgent speaks no SOCKS, and a SOCKS endpoint needs a bridge that is #108's decision. The
// URL may carry credentials, so no message below echoes it (SC-16).
const proxyUrl = z.string().superRefine((value, ctx) => {
  let protocol: string;
  try {
    protocol = new URL(value).protocol;
  } catch {
    ctx.addIssue({ code: 'custom', message: 'must be an http:// or https:// URL' });
    return;
  }
  if (protocol.startsWith('socks')) {
    ctx.addIssue({
      code: 'custom',
      message:
        'SOCKS proxies are not supported yet (ADR-003, #108): use an http:// or https:// proxy',
    });
  } else if (protocol !== 'http:' && protocol !== 'https:') {
    ctx.addIssue({ code: 'custom', message: 'must be an http:// or https:// URL' });
  }
});

// #101, SC-30: `vertex` (Gemini on Google Cloud Vertex AI, a service account, a regional endpoint) is
// the only provider production runs. The others stay for development and tests: a developer's
// machine may use a local Ollama or a free key, and no personal data ever reaches them there.
export const LLM_PROVIDERS = ['ollama', 'groq', 'gemini', 'openai', 'anthropic', 'vertex'] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

/** The one provider NODE_ENV=production accepts (#101, SC-30). */
export const PRODUCTION_LLM_PROVIDER = 'vertex' satisfies LlmProvider;

// The settings each cloud provider needs; Ollama runs locally and needs none.
export const LLM_PROVIDER_KEYS = {
  groq: ['GROQ_API_KEY'],
  gemini: ['GOOGLE_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  vertex: ['VERTEX_PROJECT_ID', 'VERTEX_SERVICE_ACCOUNT_KEY'],
} as const satisfies Record<Exclude<LlmProvider, 'ollama'>, readonly string[]>;

/** The fields a Google Cloud service-account key (JSON) must carry for the adapter to sign in. */
export interface ServiceAccountKey {
  type: 'service_account';
  client_email: string;
  private_key: string;
  project_id?: string;
}

/**
 * VERTEX_SERVICE_ACCOUNT_KEY is the base64 of the service account's JSON key: an env file value is
 * one line with no backslash (ADR-004, deploy/render-env.sh), and the key's private_key holds
 * `\n` escapes. Returns undefined for anything that is not such a key, so a caller never has to
 * print the value (SC-16).
 */
export function parseServiceAccountKey(encoded: string): ServiceAccountKey | undefined {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const key = parsed as Record<string, unknown>;
    if (
      key.type !== 'service_account' ||
      typeof key.client_email !== 'string' ||
      typeof key.private_key !== 'string' ||
      key.client_email === '' ||
      key.private_key === ''
    ) {
      return undefined;
    }
    return parsed as ServiceAccountKey;
  } catch {
    return undefined;
  }
}

// pino's levels (nestjs-pino maps Nest's log/verbose onto info/trace); `silent` turns logging off.
export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export const envSchema = z
  .object({
    // Server
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: positiveInt.default(3000),
    // SC-17: CORS uses an exact HTTP(S) origin, with no credentials, path, query or wildcard.
    FRONTEND_URL: url
      .refine((value) => {
        try {
          const parsed = new URL(value);
          return (
            ['http:', 'https:'].includes(parsed.protocol) &&
            !parsed.username &&
            !parsed.password &&
            parsed.pathname === '/' &&
            !parsed.search &&
            !parsed.hash &&
            !parsed.hostname.includes('*')
          );
        } catch {
          return false;
        }
      }, 'must be an HTTP(S) origin')
      .transform((value) => new URL(value).origin),
    // SC-04: how many reverse-proxy hops (Caddy = 1) sit in front of the API, so req.ip is the
    // client and not the proxy. 0 means the process is reached directly and X-Forwarded-For is
    // ignored, so a caller cannot spoof its address.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
    MONGODB_URI: required,

    // Auth
    JWT_SECRET: required,
    GOOGLE_CLIENT_ID: required,
    GOOGLE_CLIENT_SECRET: required,
    GOOGLE_CALLBACK_URL: url,

    // Payments
    STRIPE_SECRET_KEY: required,
    STRIPE_WEBHOOK_SECRET: required,
    // SPEC-012 BR-012-17/19/29: the Stripe Billing Portal configuration (`bpc_...`) restricted to
    // the payment method and invoices, so plan changes and cancellations go through our own
    // endpoints. Optional: without it Stripe uses the account's default portal configuration.
    STRIPE_BILLING_PORTAL_CONFIGURATION_ID: required.optional(),

    // Email
    EMAIL_FROM: required,
    SMTP_HOST: required,
    SMTP_PORT: positiveInt.default(587),
    SMTP_SECURE: flag.default(false),
    SMTP_USER: required,
    SMTP_PASS: required,
    // SPEC-008 (#8): the Amazon SES configuration set. When set, every e-mail names it and is tagged
    // with its message type in X-SES-* headers; unset (another SMTP server), no such header is sent.
    MAIL_CONFIGURATION_SET: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be up to 64 letters, digits, - or _')
      .optional(),
    // SPEC-008 (#8): the most e-mails a second this process hands to the SMTP server (the sender's
    // quota). Unset means no limit. Account e-mails go first; a send that would wait more than 5 s
    // fails as temporary.
    MAIL_MAX_PER_SECOND: positiveInt.max(1000).optional(),
    // SPEC-008 BR-008-12 (#8): the key of the one-click unsubscribe links. Optional: unset, no link or
    // header is built and every link is answered as invalid. To rotate it, move the old value to
    // UNSUBSCRIBE_PREVIOUS_SECRET: links already sent keep working while it is there.
    UNSUBSCRIBE_SECRET: signingKey.optional(),
    UNSUBSCRIBE_PREVIOUS_SECRET: signingKey.optional(),
    // SPEC-009 BR-009-03, BR-009-10: the support team's mailbox. It is where each new support request
    // is sent (BR-009-10) and the address the product shows to people who cannot sign in (BR-009-03,
    // BR-009-20). The automatic e-mails print it and the confirmation of a support request replies to
    // it (SPEC-008 part L). No default and no placeholder: a missing or malformed value stops the
    // boot, so the product never publishes an address nobody reads (AR-41).
    SUPPORT_EMAIL: z.email(),

    // Notifications
    // BR-010-27: unused until the WhatsApp channel (SPEC-025).
    WHATSAPP_API_KEY: required.optional(),

    // AI search: only the selected provider's key is required (superRefine below).
    LLM_PROVIDER: z.enum(LLM_PROVIDERS).default('ollama'),
    OLLAMA_MODEL: required.default('qwen2.5:3b'),
    OLLAMA_BASE_URL: url.default('http://localhost:11434/v1'),
    GROQ_MODEL: required.default('llama-3.1-8b-instant'),
    GROQ_API_KEY: required.optional(),
    GEMINI_MODEL: required.default('gemini-2.0-flash'),
    GOOGLE_API_KEY: required.optional(),
    OPENAI_MODEL: required.default('gpt-4o-mini'),
    OPENAI_API_KEY: required.optional(),
    ANTHROPIC_MODEL: required.default('claude-sonnet-4-20250514'),
    ANTHROPIC_API_KEY: required.optional(),
    // #101, SC-30: Gemini on Vertex AI, the only provider production accepts. Project and key are
    // required when LLM_PROVIDER is vertex (superRefine below); the key is the base64 of a service
    // account's JSON key, never an API key.
    VERTEX_PROJECT_ID: required.optional(),
    // Where the model processes the request. `us` is the nearest place that serves the search model
    // (no current Gemini model is offered in São Paulo; SECURITY.md, SC-30). Production refuses
    // `global`, which promises no location at all (superRefine below).
    // The value becomes part of the host the key and the search text are sent to, so only the shapes
    // of a real location pass: `us`, `eu`, `global` or a region such as `us-central1` (SC-14).
    VERTEX_LOCATION: z
      .string()
      .regex(
        /^(us|eu|global|[a-z]+-[a-z]+[0-9]+)$/,
        'must be us, eu, global or a region such as us-central1',
      )
      .default('us'),
    VERTEX_SEARCH_MODEL: required.default('gemini-3.5-flash-lite'),
    VERTEX_SERVICE_ACCOUNT_KEY: required.optional(),

    // File storage (Cloudflare R2)
    CLOUDFLARE_ACCOUNT_ID: required,
    R2_ACCESS_KEY_ID: required,
    R2_SECRET_ACCESS_KEY: required,
    R2_BUCKET: required,
    R2_PUBLIC_URL: url,
    // SC-18 / BR-002-08: the bucket of CLIENT files (SPEC-017), with no public access at all. A
    // separate bucket, never R2_BUCKET (served openly at R2_PUBLIC_URL; superRefine below). Optional
    // until SPEC-017: without it, client file links are refused, never signed on the public bucket.
    R2_PRIVATE_BUCKET: required.optional(),

    // Caixa access (SPEC-004, SC-24, ADR-003): every request to venda-imoveis.caixa.gov.br goes
    // through the CaixaAccess port, whose HTTP adapter reads these. Optional proxy: http(s) only.
    CAIXA_PROXY_URL: proxyUrl.optional(),
    // Milliseconds one Caixa request may take, connection to last byte; at most 2 minutes.
    CAIXA_REQUEST_TIMEOUT_MS: positiveInt.max(120_000).default(30_000),
    // Bytes a Caixa response may carry; a larger body is refused; at most 100 MiB. The list is about
    // 8 MB.
    CAIXA_MAX_DOWNLOAD_BYTES: positiveInt.max(100 * 1024 * 1024).default(20 * 1024 * 1024),

    // Scheduled jobs
    IMPORT_ENABLED: flag.default(true),
    IMPORT_ON_START_UP: flag.default(false),
    // SPEC-004 BR-004-18: the detail-page collection that runs inside the daily import (part 4).
    // Off, the pass collects nothing and the daily update still completes. It replaces the old
    // scraper cron, so there is no start-up switch of its own: IMPORT_ON_START_UP runs the whole
    // day, collection included.
    SCRAPER_ENABLED: flag.default(true),
    REMINDERS_ENABLED: flag.default(true),
    // SPEC-008 BR-008-32: delivery attempts of one reminder (the first included) before it is FAILED.
    REMINDERS_MAX_ATTEMPTS: positiveInt.max(10).default(3),
    // SPEC-012 (ADR-005): the daily job that re-reads subscriptions from the payment provider.
    SUBSCRIPTIONS_RECONCILE_ENABLED: flag.default(true),
    // SPEC-010 BR-010-15: the daily job that deletes the personal data of closed accounts (AR-04).
    ACCOUNT_PURGE_ENABLED: flag.default(true),
    // SPEC-010 BR-010-11: the worker that builds the data exports (AR-04). A request is queued
    // whatever this says; with it off nothing is built until it is switched on again.
    DATA_EXPORT_ENABLED: flag.default(true),
    // SPEC-010 BR-010-21: the daily job that deletes the documents of journeys closed more than
    // DOCUMENT_RETENTION_YEARS ago (AR-04). Needs the closed-journey files source SPEC-017 binds;
    // until then it finds nothing.
    DOCUMENT_RETENTION_ENABLED: flag.default(true),
    // SPEC-009 BR-009-07: the worker that (re)sends the support emails of the outbox (AR-04). A
    // request is stored and its mails are tried at once whatever this says; with it off a failed
    // mail waits until it is switched on again.
    SUPPORT_MAIL_JOB_ENABLED: flag.default(true),
    // SPEC-008 BR-008-22 (#8): the daily digest job. OFF unless set, read at every tick: with it off
    // the job reads, claims, writes and sends nothing (docs/runbooks/daily-digest.md).
    DIGEST_ENABLED: flag.default(false),
    // SPEC-008 BR-008-27 (AR-43): the most items one section of a digest shows; 1 to 50.
    DIGEST_SECTION_LIMIT: positiveInt.max(50).default(10),
    NEIGHBORHOODS_CACHE_ENABLED: flag.default(false),
    // Milliseconds; 600000 = 10 minutes.
    NEIGHBORHOODS_CACHE_TTL: positiveInt.default(600_000),
    // AR-35: the time MongoDB may spend on one search or options query (maxTimeMS), in
    // milliseconds; past it the request answers SEARCH_BUSY. 5000 = 5 seconds.
    SEARCH_MAX_TIME_MS: positiveInt.default(DEFAULT_SEARCH_MAX_TIME_MS),

    // Business settings (AR-43): product decisions that change without a code change. The
    // defaults are the values the code carried as constants before (#74).
    // How many saved filters one user may keep (SPEC-007; the per-plan number is open, Q-15).
    SAVED_FILTERS_MAX_PER_USER: positiveInt.default(10),
    // SPEC-007: how many scheduled reminders one account may hold (AR-15, AR-43).
    REMINDERS_MAX_PER_USER: positiveInt.default(50),
    // SPEC-007: how many new reminders one account may create in 24 hours (AR-15, AR-43).
    REMINDERS_MAX_CREATED_PER_DAY: positiveInt.default(50),
    // SPEC-012 BR-012-28 (D-47): days an office stays fully working after its subscription lapsed,
    // before it becomes read-only until it pays again.
    SUBSCRIPTION_GRACE_DAYS: positiveInt.default(10),
    // SPEC-012 BR-012-29 (D-48, Q-21): days after the first payment's confirmation in which
    // cancelling the first subscription refunds it in full (CDC art. 49).
    REFUND_WINDOW_DAYS: positiveInt.default(7),
    // SPEC-005 BR-005-28 (PRD D-65, SC-04): any signed-in account may open a property's matrícula,
    // and each call signs a URL for a private file, so each account may ask for this many links
    // (MATRICULA_LINK_RATE_LIMIT) in each window of this many minutes
    // (MATRICULA_LINK_RATE_WINDOW_MINUTES). 60 an hour is far above reading a few properties.
    MATRICULA_LINK_RATE_LIMIT: positiveInt.default(60),
    MATRICULA_LINK_RATE_WINDOW_MINUTES: positiveInt.default(60),
    // The same route, per client address (SPEC-005 BR-005-28, D-65, SC-04): links one address may
    // ask for in each window of this many minutes, whatever the accounts behind it.
    MATRICULA_LINK_ORIGIN_RATE_LIMIT: positiveInt.default(60),
    MATRICULA_LINK_ORIGIN_RATE_WINDOW_MINUTES: positiveInt.default(60),
    // #220, PRD D-64, SPEC-006 BR-006-11 (SC-04): natural-language search calls a paid model, so each
    // account may make this many requests (AI_SEARCH_RATE_LIMIT) in each window of this many
    // minutes (AI_SEARCH_RATE_WINDOW_MINUTES). 30 an hour is far above a person refining a search by
    // hand and bounds what one account (or a stolen session) can spend.
    AI_SEARCH_RATE_LIMIT: positiveInt.default(30),
    AI_SEARCH_RATE_WINDOW_MINUTES: positiveInt.default(60),
    // SPEC-006 BR-006-11: the longest description a natural-language search accepts, in characters;
    // a longer one is refused (400) before any model call.
    AI_SEARCH_MAX_LENGTH: positiveInt.default(500),

    // Privacy (SPEC-010 BR-010-05): whether an account that has not accepted the current terms and
    // privacy policy is refused the account features (403 TERMS_ACCEPTANCE_REQUIRED). Recording
    // acceptances is always on. Off by default while no screen asks for the acceptance; the
    // frontend change that adds it flips the default to true.
    TERMS_ENFORCEMENT_ENABLED: flag.default(false),
    // SPEC-010 BR-010-15 (AR-43): the legal ceiling, in days, between the closure of an account and
    // the deletion of its personal data (RNF-24). The purge job runs daily and normally finishes
    // within one day; this value is what the alert and the health text are measured against.
    ACCOUNT_PURGE_MAX_DAYS: positiveInt.default(30),
    // SPEC-010 BR-010-15: an error is logged when a closed account is still not purged this many
    // days after its closure, early enough to act before ACCOUNT_PURGE_MAX_DAYS (superRefine).
    ACCOUNT_PURGE_ALERT_DAYS: positiveInt.default(25),
    // SPEC-010 BR-010-11: days an export stays downloadable after it became ready, then it is
    // deleted (RNF-22).
    EXPORT_TTL_DAYS: positiveInt.default(7),
    // SPEC-010 BR-010-18, BR-010-24 (AR-43): whole years a closed journey's documents are kept after
    // its closing date (RNF-24, D-38). A setting, so a period the lawyer confirms differently takes
    // effect without a code change; provisional until the validation of BR-010-26 is recorded.
    DOCUMENT_RETENTION_YEARS: positiveInt.default(5),
    // SPEC-010 BR-010-25 (DL-010-07): whether the routes marked @RequiresLegalValidation refuse
    // requests until a lawyer's validation is recorded. Unset means true in production and false
    // elsewhere (legalGateEnforced in env.ts); a staging environment sets it to true.
    LEGAL_GATE_ENFORCED: flag.optional(),

    // SPEC-004 BR-004-04 (AR-43): the least share of the last applied list's rows a new list must
    // have, else it is rejected as truncated. A ratio in (0, 1]; 0.8 is 80%.
    IMPORT_MIN_ROW_RATIO: z.coerce.number().gt(0).max(1).default(0.8),
    // SPEC-004 BR-004-31 (AR-43): the national-holiday calendar, comma-separated YYYY-MM-DD days in
    // Brasília. A holiday is not a business day, so a day with no new Caixa list is not a failure.
    // Default empty: only weekends then count as non-business days, with a warning in the log.
    NATIONAL_HOLIDAYS: holidayList.default([]),
    // SPEC-004 BR-004-01..03 (AR-43): the daily import's window, Brasília time. No attempt before
    // IMPORT_WINDOW_START or from IMPORT_CUTOFF on; at the cutoff the day is decided.
    IMPORT_WINDOW_START: timeOfDay.default('06:00'),
    IMPORT_CUTOFF: timeOfDay.default('12:00'),
    // SPEC-004 BR-004-02: at most this many attempts a day (1-48), IMPORT_ATTEMPT_SPACING_MINUTES
    // (at least 5, the tick) apart: Caixa is asked politely, never in a tight loop (SC-24, ADR-003).
    IMPORT_MAX_ATTEMPTS: positiveInt.max(48).default(12),
    IMPORT_ATTEMPT_SPACING_MINUTES: positiveInt.min(5).default(30),

    // SPEC-004 BR-004-18..21 (AR-43, SC-24): the daily detail-page collection budget. Caixa is asked
    // politely: at most ENRICHMENT_DAILY_PAGES detail pages a Brasília day, ENRICHMENT_CONCURRENCY
    // requests in flight (1-4) and ENRICHMENT_MIN_PAUSE_MS (at least 1000) between two request
    // starts, fixed, never randomised. See docs/runbooks/caixa-import.md for how to size them.
    ENRICHMENT_DAILY_PAGES: positiveInt.max(100_000).default(300),
    // A second, wider bound: every request to Caixa a Brasília day counts (pages, photos and
    // documents), so a day of properties with many files cannot ask Caixa for more than this.
    ENRICHMENT_DAILY_REQUESTS: positiveInt.max(1_000_000).default(2000),
    ENRICHMENT_CONCURRENCY: positiveInt.max(4).default(1),
    ENRICHMENT_MIN_PAUSE_MS: positiveInt.min(1000).max(3_600_000).default(5000),
    // BR-004-19: every active property's detail data is refreshed at least this many days apart.
    ENRICHMENT_MAX_STALENESS_DAYS: positiveInt.max(365).default(7),
    // BR-004-21: a property whose page failed is left alone for this many days, doubling with each
    // consecutive failure up to a bound (16 days or this value, whichever is larger).
    ENRICHMENT_FAILURE_BACKOFF_DAYS: positiveInt.max(60).default(1),
    // This many failures in a row (timeouts, unreachable, unreadable pages) stop the pass for the
    // run: something is wrong on the way to Caixa. It is not a block (BR-004-20) and not an alert.
    ENRICHMENT_MAX_CONSECUTIVE_FAILURES: positiveInt.max(1000).default(5),
    // BR-004-22: the copies kept of a property's files. Photos per property, and the size above
    // which a photo or a document (matrícula, edital) is refused instead of stored.
    ENRICHMENT_MAX_PHOTOS: positiveInt.max(30).default(12),
    ENRICHMENT_MAX_PHOTO_BYTES: positiveInt.max(20 * 1024 * 1024).default(5 * 1024 * 1024),
    ENRICHMENT_MAX_DOCUMENT_BYTES: positiveInt.max(100 * 1024 * 1024).default(20 * 1024 * 1024),

    // Observability (ARCHITECTURE §11)
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    // AR-46: the HMAC key of the hashed user id in log lines. Required in production (superRefine
    // below); elsewhere it may be absent, and then no user id is logged at all: there is no
    // fallback key (AR-41).
    LOG_HASH_SECRET: z.string().min(32).optional(),
    // AR-47: absent means Sentry stays inert (src/instrument.ts).
    SENTRY_DSN: url.optional(),
  })
  .superRefine(
    (env, ctx) => {
      // Runs even when other variables failed (`when` below), so one boot lists every problem.
      // AR-41/AR-46: production never runs without the log hash key.
      if (env.NODE_ENV === 'production' && !env.LOG_HASH_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['LOG_HASH_SECRET'],
          message: 'required when NODE_ENV is production',
        });
      }
      // SPEC-008 BR-008-12: the digest is an optional e-mail, so it is not switched on without the
      // key that seals its one-click unsubscribe link.
      if (env.DIGEST_ENABLED === true && !env.UNSUBSCRIBE_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['UNSUBSCRIBE_SECRET'],
          message: 'required when DIGEST_ENABLED is true',
        });
      }
      // BR-004-02: a window that closes before it opens would never attempt anything. (The
      // fields may have failed their own checks, hence the type guard.)
      // (`HH:mm` is zero-padded, so the strings order as the times do.)
      if (
        typeof env.IMPORT_WINDOW_START === 'string' &&
        typeof env.IMPORT_CUTOFF === 'string' &&
        env.IMPORT_WINDOW_START >= env.IMPORT_CUTOFF
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['IMPORT_CUTOFF'],
          message: 'must be later than IMPORT_WINDOW_START',
        });
      }
      // BR-010-15: an alert after the ceiling would never warn anybody in time.
      if (env.ACCOUNT_PURGE_ALERT_DAYS > env.ACCOUNT_PURGE_MAX_DAYS) {
        ctx.addIssue({
          code: 'custom',
          path: ['ACCOUNT_PURGE_ALERT_DAYS'],
          message: 'must not be more than ACCOUNT_PURGE_MAX_DAYS',
        });
      }
      // SC-18: a client file in the public bucket would be reachable at R2_PUBLIC_URL, unsigned.
      if (env.R2_PRIVATE_BUCKET !== undefined && env.R2_PRIVATE_BUCKET === env.R2_BUCKET) {
        ctx.addIssue({
          code: 'custom',
          path: ['R2_PRIVATE_BUCKET'],
          message: 'must not be R2_BUCKET, which is served publicly',
        });
      }
      // #101, SC-30: production sends data to one AI subprocessor only, the one the privacy policy
      // and SECURITY.md list. An unset LLM_PROVIDER is the local default, so it is refused too.
      if (env.NODE_ENV === 'production' && env.LLM_PROVIDER !== PRODUCTION_LLM_PROVIDER) {
        ctx.addIssue({
          code: 'custom',
          path: ['LLM_PROVIDER'],
          message: `must be ${PRODUCTION_LLM_PROVIDER} when NODE_ENV is production (SC-30)`,
        });
      }
      if (env.NODE_ENV === 'production' && env.VERTEX_LOCATION === 'global') {
        ctx.addIssue({
          code: 'custom',
          path: ['VERTEX_LOCATION'],
          message:
            'must name a location when NODE_ENV is production: `global` processes anywhere (SC-30)',
        });
      }
      // The provider itself may be the invalid value, hence the lookup guard.
      const provider = env.LLM_PROVIDER;
      if (provider === 'ollama' || !(provider in LLM_PROVIDER_KEYS)) return;
      // Production may boot before the Google Cloud project exists (#101): the AI search is off for
      // everyone until a membership source is bound (SC-22), and the adapter fails closed, with a
      // warning at start-up, until the settings are there. A key that is given is still validated.
      const optionalHere = provider === 'vertex' && env.NODE_ENV === 'production';
      for (const key of LLM_PROVIDER_KEYS[provider]) {
        if (!env[key] && !optionalHere) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `required when LLM_PROVIDER is ${provider}`,
          });
        }
      }
      if (
        provider === 'vertex' &&
        env.VERTEX_SERVICE_ACCOUNT_KEY &&
        !parseServiceAccountKey(env.VERTEX_SERVICE_ACCOUNT_KEY)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['VERTEX_SERVICE_ACCOUNT_KEY'],
          message: 'must be the base64 of a Google Cloud service-account JSON key',
        });
      }
    },
    { when: () => true },
  );

export type Env = z.output<typeof envSchema>;

/** The variable names the schema reads, for the .env.example check (AR-44). */
export const ENV_KEYS = Object.keys(envSchema.shape) as (keyof Env)[];
