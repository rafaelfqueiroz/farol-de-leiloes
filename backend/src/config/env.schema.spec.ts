// AR-41: the environment is validated at boot. Missing secrets stop it, flags parse as written,
// tunables default, and the error names variables without ever echoing a value (SC-16).
import { describe, expect, it } from 'vitest';
import { TEST_ENV, VERTEX_TEST_ENV, testEnv } from '../../test/support/test-env.js';
import { legalGateEnforced, validateEnv } from './env.js';
import { ENV_KEYS } from './env.schema.js';
import { r2ConfigFrom } from './r2.config.js';
import { schedulerConfigFrom } from './scheduler.config.js';
import { businessConfigFrom } from './business.config.js';

function errorOf(raw: Record<string, string | undefined>): string {
  try {
    validateEnv(raw);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected validateEnv to throw');
}

describe('validateEnv', () => {
  it('accepts the complete test environment', () => {
    expect(() => testEnv()).not.toThrow();
  });

  it.each(['JWT_SECRET', 'STRIPE_SECRET_KEY', 'SMTP_PASS', 'R2_SECRET_ACCESS_KEY', 'MONGODB_URI'])(
    'refuses to boot without %s, in every environment',
    (name) => {
      for (const NODE_ENV of ['development', 'test', 'production']) {
        expect(errorOf({ ...TEST_ENV, NODE_ENV, [name]: undefined })).toContain(`${name}: missing`);
      }
    },
  );

  it('SPEC-008 BR-008-32: REMINDERS_MAX_ATTEMPTS defaults to 3 and takes 1 to 10', () => {
    expect(schedulerConfigFrom(validateEnv({ ...TEST_ENV })).reminders.maxAttempts).toBe(3);
    expect(
      schedulerConfigFrom(validateEnv({ ...TEST_ENV, REMINDERS_MAX_ATTEMPTS: '5' })).reminders
        .maxAttempts,
    ).toBe(5);
    for (const value of ['0', '11', '-1', 'abc', '2.5']) {
      expect(errorOf({ ...TEST_ENV, REMINDERS_MAX_ATTEMPTS: value })).toContain(
        'REMINDERS_MAX_ATTEMPTS',
      );
    }
  });

  it('SPEC-009 BR-009-03: SUPPORT_EMAIL has no default: missing, empty or malformed stops the boot', () => {
    for (const NODE_ENV of ['development', 'test', 'production']) {
      expect(errorOf({ ...TEST_ENV, NODE_ENV, SUPPORT_EMAIL: undefined })).toContain(
        'SUPPORT_EMAIL:',
      );
    }
    expect(errorOf({ ...TEST_ENV, SUPPORT_EMAIL: '' })).toContain('SUPPORT_EMAIL:');
    expect(errorOf({ ...TEST_ENV, SUPPORT_EMAIL: 'nao-e-um-email' })).toContain('SUPPORT_EMAIL:');
    expect(errorOf({ ...TEST_ENV, SUPPORT_EMAIL: 'nao-e-um-email' })).not.toContain(
      'nao-e-um-email',
    );
    expect(testEnv({ SUPPORT_EMAIL: 'equipe-ficticia@example.test' }).SUPPORT_EMAIL).toBe(
      'equipe-ficticia@example.test',
    );
  });

  it('treats an empty value as missing (`KEY=` in a .env file)', () => {
    expect(errorOf({ ...TEST_ENV, JWT_SECRET: '' })).toContain('JWT_SECRET: missing');
  });

  it('lists every problem at once, by name, and never a value', () => {
    const message = errorOf({
      ...TEST_ENV,
      JWT_SECRET: undefined,
      FRONTEND_URL: 'not-a-url-value',
      IMPORT_ENABLED: 'maybe-value',
      PORT: 'abc-value',
      STRIPE_SECRET_KEY: undefined,
    });

    for (const name of [
      'JWT_SECRET',
      'FRONTEND_URL',
      'IMPORT_ENABLED',
      'PORT',
      'STRIPE_SECRET_KEY',
    ]) {
      expect(message).toContain(`${name}:`);
    }
    for (const value of [
      ...Object.values(TEST_ENV),
      'not-a-url-value',
      'maybe-value',
      'abc-value',
    ]) {
      expect(message).not.toContain(value);
    }
  });

  it('reads "false" as false and "true" as true (z.stringbool, not z.coerce.boolean)', () => {
    const env = testEnv({
      IMPORT_ENABLED: 'false',
      NEIGHBORHOODS_CACHE_ENABLED: 'true',
      SMTP_SECURE: 'false',
    });
    expect(env.IMPORT_ENABLED).toBe(false);
    expect(env.NEIGHBORHOODS_CACHE_ENABLED).toBe(true);
    expect(env.SMTP_SECURE).toBe(false);
  });

  it('defaults the non-secret tunables', () => {
    const env = testEnv({ NODE_ENV: undefined });
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      SMTP_PORT: 587,
      SMTP_SECURE: false,
      LLM_PROVIDER: 'ollama',
      OLLAMA_BASE_URL: 'http://localhost:11434/v1',
      IMPORT_ENABLED: true,
      IMPORT_ON_START_UP: false,
      SCRAPER_ENABLED: true,
      REMINDERS_ENABLED: true,
      REMINDERS_MAX_ATTEMPTS: 3,
      SUBSCRIPTIONS_RECONCILE_ENABLED: true,
      ACCOUNT_PURGE_ENABLED: true,
      DATA_EXPORT_ENABLED: true,
      DOCUMENT_RETENTION_ENABLED: true,
      SUPPORT_MAIL_JOB_ENABLED: true,
      // SPEC-008: the digest stays off until it is switched on by hand.
      DIGEST_ENABLED: false,
      DIGEST_SECTION_LIMIT: 10,
      NEIGHBORHOODS_CACHE_ENABLED: false,
      NEIGHBORHOODS_CACHE_TTL: 600_000,
      SEARCH_MAX_TIME_MS: 5_000,
      SAVED_FILTERS_MAX_PER_USER: 10,
      REMINDERS_MAX_PER_USER: 50,
      REMINDERS_MAX_CREATED_PER_DAY: 50,
      SUBSCRIPTION_GRACE_DAYS: 10,
      REFUND_WINDOW_DAYS: 7,
      MATRICULA_LINK_RATE_LIMIT: 60,
      MATRICULA_LINK_RATE_WINDOW_MINUTES: 60,
      MATRICULA_LINK_ORIGIN_RATE_LIMIT: 60,
      MATRICULA_LINK_ORIGIN_RATE_WINDOW_MINUTES: 60,
      AI_SEARCH_RATE_LIMIT: 30,
      AI_SEARCH_RATE_WINDOW_MINUTES: 60,
      AI_SEARCH_MAX_LENGTH: 500,
      TERMS_ENFORCEMENT_ENABLED: false,
      ACCOUNT_PURGE_MAX_DAYS: 30,
      ACCOUNT_PURGE_ALERT_DAYS: 25,
      EXPORT_TTL_DAYS: 7,
      DOCUMENT_RETENTION_YEARS: 5,
    });
  });

  describe('business settings (AR-43)', () => {
    it.each([
      'SAVED_FILTERS_MAX_PER_USER',
      'REMINDERS_MAX_PER_USER',
      'REMINDERS_MAX_CREATED_PER_DAY',
      'SUBSCRIPTION_GRACE_DAYS',
      'REFUND_WINDOW_DAYS',
      'MATRICULA_LINK_RATE_LIMIT',
      'MATRICULA_LINK_RATE_WINDOW_MINUTES',
      'MATRICULA_LINK_ORIGIN_RATE_LIMIT',
      'MATRICULA_LINK_ORIGIN_RATE_WINDOW_MINUTES',
      'AI_SEARCH_RATE_LIMIT',
      'AI_SEARCH_RATE_WINDOW_MINUTES',
      'AI_SEARCH_MAX_LENGTH',
      'ACCOUNT_PURGE_MAX_DAYS',
      'ACCOUNT_PURGE_ALERT_DAYS',
      'EXPORT_TTL_DAYS',
      'DOCUMENT_RETENTION_YEARS',
    ])('%s is a positive integer', (key) => {
      expect(testEnv({ [key]: '25' })[key as 'SAVED_FILTERS_MAX_PER_USER']).toBe(25);
      for (const bad of ['0', '-1', '1.5', 'many']) {
        expect(errorOf({ ...TEST_ENV, [key]: bad })).toContain(`${key}:`);
      }
    });

    it('treats an empty value as unset and takes the default', () => {
      expect(testEnv({ SAVED_FILTERS_MAX_PER_USER: '' }).SAVED_FILTERS_MAX_PER_USER).toBe(10);
    });
  });

  it.each([
    '*',
    'file:///tmp/app',
    'https://user:pass@example.test',
    'https://*.example.test',
    'https://example.test/path',
    'https://example.test?query=1',
    'https://example.test#fragment',
  ])(
    'SC-17: refuses a frontend URL that is not a single exact HTTP(S) origin: %s',
    (FRONTEND_URL) => expect(errorOf({ ...TEST_ENV, FRONTEND_URL })).toContain('FRONTEND_URL:'),
  );

  it.each([
    ['https://app.example.test/', 'https://app.example.test'],
    ['https://APP.example.test:443/', 'https://app.example.test'],
    ['http://localhost:3001/', 'http://localhost:3001'],
  ])('SC-17: normalizes FRONTEND_URL %s for every URL-building consumer', (input, origin) => {
    const config = testEnv({ FRONTEND_URL: input });
    expect(config.FRONTEND_URL).toBe(origin);
    for (const path of [
      '/auth/callback',
      '/verify-email/test-token',
      '/reset-password/test-token',
      '/plans/success',
      '/plans/cancel',
    ]) {
      expect(new URL(`${config.FRONTEND_URL}${path}`).pathname).toBe(path);
    }
  });

  it('coerces numbers', () => {
    expect(testEnv({ PORT: '8080', NEIGHBORHOODS_CACHE_TTL: '1000' })).toMatchObject({
      PORT: 8080,
      NEIGHBORHOODS_CACHE_TTL: 1000,
    });
  });

  describe('LLM keys', () => {
    it('needs no key for ollama, and leaves the other providers keys optional', () => {
      expect(testEnv({ LLM_PROVIDER: 'ollama' }).GROQ_API_KEY).toBeUndefined();
    });

    it.each([
      ['groq', 'GROQ_API_KEY'],
      ['gemini', 'GOOGLE_API_KEY'],
      ['openai', 'OPENAI_API_KEY'],
      ['anthropic', 'ANTHROPIC_API_KEY'],
    ])('requires the key of the selected provider (%s → %s)', (provider, key) => {
      expect(errorOf({ ...TEST_ENV, LLM_PROVIDER: provider })).toContain(
        `${key}: required when LLM_PROVIDER is ${provider}`,
      );
      expect(
        testEnv({ LLM_PROVIDER: provider, [key]: 'test-llm-key' })[key as 'GROQ_API_KEY'],
      ).toBe('test-llm-key');
    });

    it('reports the selected key together with the other problems', () => {
      const message = errorOf({ ...TEST_ENV, LLM_PROVIDER: 'groq', JWT_SECRET: undefined });
      expect(message).toContain('JWT_SECRET: missing');
      expect(message).toContain('GROQ_API_KEY: required when LLM_PROVIDER is groq');
    });

    it('refuses an unknown provider', () => {
      expect(errorOf({ ...TEST_ENV, LLM_PROVIDER: 'mystery' })).toContain('LLM_PROVIDER:');
    });
  });

  describe('Vertex AI Gemini, the only production provider (#101, SC-30)', () => {
    const vertex = VERTEX_TEST_ENV;

    it.each(['ollama', 'groq', 'gemini', 'openai', 'anthropic'])(
      'refuses to boot in production with LLM_PROVIDER=%s, naming the variable and never a value',
      (provider) => {
        const message = errorOf({
          ...TEST_ENV,
          NODE_ENV: 'production',
          LLM_PROVIDER: provider,
          GROQ_API_KEY: 'test-llm-key',
          GOOGLE_API_KEY: 'test-llm-key',
          OPENAI_API_KEY: 'test-llm-key',
          ANTHROPIC_API_KEY: 'test-llm-key',
        });
        expect(message).toContain('LLM_PROVIDER: must be vertex when NODE_ENV is production');
        expect(message).not.toContain('test-llm-key');
      },
    );

    it('refuses to boot in production when LLM_PROVIDER is not set (the default is a local model)', () => {
      expect(errorOf({ ...TEST_ENV, NODE_ENV: 'production' })).toContain(
        'LLM_PROVIDER: must be vertex when NODE_ENV is production',
      );
    });

    it('boots in production with vertex', () => {
      expect(testEnv({ ...vertex, NODE_ENV: 'production' }).LLM_PROVIDER).toBe('vertex');
    });

    it.each(['development', 'test'])('keeps every provider available in %s', (NODE_ENV) => {
      expect(testEnv({ NODE_ENV, LLM_PROVIDER: 'ollama' }).LLM_PROVIDER).toBe('ollama');
      expect(
        testEnv({ NODE_ENV, LLM_PROVIDER: 'groq', GROQ_API_KEY: 'test-llm-key' }).LLM_PROVIDER,
      ).toBe('groq');
      expect(testEnv({ NODE_ENV, ...vertex }).LLM_PROVIDER).toBe('vertex');
    });

    it('requires the project and the service-account key when LLM_PROVIDER is vertex', () => {
      const message = errorOf({ ...TEST_ENV, LLM_PROVIDER: 'vertex' });
      expect(message).toContain('VERTEX_PROJECT_ID: required when LLM_PROVIDER is vertex');
      expect(message).toContain('VERTEX_SERVICE_ACCOUNT_KEY: required when LLM_PROVIDER is vertex');
    });

    it('boots in production WITHOUT the project and the key: the AI search is not set up yet and fails closed', () => {
      const env = testEnv({ NODE_ENV: 'production', LLM_PROVIDER: 'vertex' });
      expect(env.LLM_PROVIDER).toBe('vertex');
      expect(env.VERTEX_PROJECT_ID).toBeUndefined();
      expect(env.VERTEX_SERVICE_ACCOUNT_KEY).toBeUndefined();
    });

    it('still refuses a malformed key in production when one is given, without echoing it', () => {
      const message = errorOf({
        ...TEST_ENV,
        NODE_ENV: 'production',
        LLM_PROVIDER: 'vertex',
        VERTEX_SERVICE_ACCOUNT_KEY: 'not-a-key',
      });
      expect(message).toContain('VERTEX_SERVICE_ACCOUNT_KEY:');
      expect(message).not.toContain('not-a-key');
    });

    it('needs neither for another provider', () => {
      const env = testEnv({ LLM_PROVIDER: 'ollama' });
      expect(env.VERTEX_PROJECT_ID).toBeUndefined();
      expect(env.VERTEX_SERVICE_ACCOUNT_KEY).toBeUndefined();
    });

    it('defaults the location to the US multi-region and takes another one as written', () => {
      // No current Gemini model is offered in São Paulo (SECURITY.md, SC-30), so the default is not it.
      expect(testEnv(vertex).VERTEX_LOCATION).toBe('us');
      expect(testEnv({ ...vertex, VERTEX_LOCATION: 'eu' }).VERTEX_LOCATION).toBe('eu');
    });

    it.each(['GLOBAL', ' global', 'attacker.example/x?', 'us central1', 'a@b', 'us-central'])(
      'refuses %j as a location: the value becomes part of the host the key is sent to (SC-14)',
      (location) => {
        expect(errorOf({ ...TEST_ENV, ...vertex, VERTEX_LOCATION: location })).toContain(
          'VERTEX_LOCATION:',
        );
      },
    );

    it.each(['us', 'eu', 'global', 'us-central1', 'southamerica-east1', 'europe-west4'])(
      'accepts %s as a location',
      (location) => {
        expect(testEnv({ ...vertex, VERTEX_LOCATION: location }).VERTEX_LOCATION).toBe(location);
      },
    );

    it('refuses the global location in production, where nothing says where data is processed', () => {
      const production = { ...vertex, NODE_ENV: 'production', VERTEX_LOCATION: 'global' };
      expect(errorOf({ ...TEST_ENV, ...production })).toContain(
        'VERTEX_LOCATION: must name a location when NODE_ENV is production',
      );
      expect(testEnv({ ...vertex, VERTEX_LOCATION: 'global' }).VERTEX_LOCATION).toBe('global');
    });

    it('defaults the search model and takes another one as written', () => {
      expect(testEnv(vertex).VERTEX_SEARCH_MODEL).toBe('gemini-3.5-flash-lite');
      expect(testEnv({ ...vertex, VERTEX_SEARCH_MODEL: 'gemini-test' }).VERTEX_SEARCH_MODEL).toBe(
        'gemini-test',
      );
    });

    it.each([
      ['not base64 JSON', 'not-base64-@@@'],
      ['base64 of text that is not JSON', Buffer.from('plain text').toString('base64')],
      ['base64 of JSON that is not an object', Buffer.from('[1]').toString('base64')],
      [
        'a key of the wrong type',
        Buffer.from(
          JSON.stringify({ type: 'authorized_user', client_email: 'a@b.test', private_key: 'x' }),
        ).toString('base64'),
      ],
      [
        'a key without a private key',
        Buffer.from(JSON.stringify({ type: 'service_account', client_email: 'a@b.test' })).toString(
          'base64',
        ),
      ],
    ])('refuses %s as the service-account key, without echoing it (SC-16)', (_what, value) => {
      const message = errorOf({ ...TEST_ENV, ...vertex, VERTEX_SERVICE_ACCOUNT_KEY: value });
      expect(message).toContain('VERTEX_SERVICE_ACCOUNT_KEY:');
      expect(message).not.toContain(value);
    });
  });

  describe('observability (ARCHITECTURE §11)', () => {
    it('requires LOG_HASH_SECRET in production only (AR-41, AR-46)', () => {
      expect(
        errorOf({ ...TEST_ENV, NODE_ENV: 'production', LOG_HASH_SECRET: undefined }),
      ).toContain('LOG_HASH_SECRET: required when NODE_ENV is production');
      for (const NODE_ENV of ['development', 'test']) {
        expect(testEnv({ NODE_ENV, LOG_HASH_SECRET: undefined }).LOG_HASH_SECRET).toBeUndefined();
      }
    });

    it('refuses a LOG_HASH_SECRET shorter than 32 characters', () => {
      expect(errorOf({ ...TEST_ENV, LOG_HASH_SECRET: 'too-short-key' })).toContain(
        'LOG_HASH_SECRET:',
      );
      expect(testEnv({ LOG_HASH_SECRET: 'k'.repeat(32) }).LOG_HASH_SECRET).toBe('k'.repeat(32));
    });

    it('defaults LOG_LEVEL to info and refuses an unknown level', () => {
      expect(testEnv({ LOG_LEVEL: undefined }).LOG_LEVEL).toBe('info');
      expect(testEnv({ LOG_LEVEL: 'debug' }).LOG_LEVEL).toBe('debug');
      expect(errorOf({ ...TEST_ENV, LOG_LEVEL: 'verbose' })).toContain('LOG_LEVEL:');
    });

    it('keeps the test environment silent (TESTING §2)', () => {
      expect(testEnv().LOG_LEVEL).toBe('silent');
    });

    it('defaults TRUST_PROXY_HOPS to 0 and accepts only a non-negative integer (SC-04)', () => {
      expect(testEnv().TRUST_PROXY_HOPS).toBe(0);
      expect(testEnv({ TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);
      expect(errorOf({ ...TEST_ENV, TRUST_PROXY_HOPS: '-1' })).toContain('TRUST_PROXY_HOPS:');
      expect(errorOf({ ...TEST_ENV, TRUST_PROXY_HOPS: '1.5' })).toContain('TRUST_PROXY_HOPS:');
    });

    it('leaves SENTRY_DSN optional, in production too, and refuses a malformed one', () => {
      expect(testEnv({ ...VERTEX_TEST_ENV, NODE_ENV: 'production' }).SENTRY_DSN).toBeUndefined();
      expect(testEnv({ SENTRY_DSN: 'https://key@o0.ingest.example.test/1' }).SENTRY_DSN).toBe(
        'https://key@o0.ingest.example.test/1',
      );
      expect(errorOf({ ...TEST_ENV, SENTRY_DSN: 'not-a-dsn' })).toContain('SENTRY_DSN:');
    });
  });

  // SPEC-008 (#8): the key of the unsubscribe links. Optional: without it no link is built and
  // every one is answered as invalid.
  describe('unsubscribe link keys (SC-16)', () => {
    const KEY = 'k'.repeat(32);

    it('is optional, in production too', () => {
      const env = testEnv({ ...VERTEX_TEST_ENV, NODE_ENV: 'production' });

      expect(env.UNSUBSCRIBE_SECRET).toBeUndefined();
      expect(env.UNSUBSCRIBE_PREVIOUS_SECRET).toBeUndefined();
    });

    it.each(['UNSUBSCRIBE_SECRET', 'UNSUBSCRIBE_PREVIOUS_SECRET'] as const)(
      'refuses a %s shorter than 32 bytes, without echoing it',
      (name) => {
        const short = 'short-value-that-is-not-echoed';

        const message = errorOf({ ...TEST_ENV, [name]: short });

        expect(message).toContain(`${name}:`);
        expect(message).not.toContain(short);
        expect(testEnv({ [name]: KEY })[name]).toBe(KEY);
      },
    );

    it('counts bytes, not characters', () => {
      // 16 two-byte characters are 32 bytes
      expect(testEnv({ UNSUBSCRIBE_SECRET: 'é'.repeat(16) }).UNSUBSCRIBE_SECRET).toBeDefined();
      expect(errorOf({ ...TEST_ENV, UNSUBSCRIBE_SECRET: 'é'.repeat(15) })).toContain(
        'UNSUBSCRIBE_SECRET:',
      );
    });
  });

  describe('the private bucket of client files (SC-18, BR-002-08)', () => {
    it('is optional, in production too (until SPEC-017)', () => {
      expect(
        testEnv({ ...VERTEX_TEST_ENV, NODE_ENV: 'production' }).R2_PRIVATE_BUCKET,
      ).toBeUndefined();
      expect(testEnv({ R2_PRIVATE_BUCKET: 'test-private' }).R2_PRIVATE_BUCKET).toBe('test-private');
    });

    it('refuses to boot when it is the public bucket', () => {
      expect(errorOf({ ...TEST_ENV, R2_PRIVATE_BUCKET: TEST_ENV.R2_BUCKET })).toContain(
        'R2_PRIVATE_BUCKET: must not be R2_BUCKET, which is served publicly',
      );
    });
  });

  it('describes every variable once', () => {
    expect(new Set(ENV_KEYS).size).toBe(ENV_KEYS.length);
  });
});

describe('namespaced configs built from the validated environment', () => {
  it('maps the scheduler flags and cache settings', () => {
    const config = schedulerConfigFrom(
      testEnv({
        IMPORT_ENABLED: 'false',
        SCRAPER_ENABLED: 'false',
        NEIGHBORHOODS_CACHE_TTL: '5',
      }),
    );
    expect(config).toEqual({
      import: { enabled: false, onStartup: false },
      scraper: { enabled: false },
      cache: { neighborhoodsTtl: 5, neighborhoodsEnabled: false },
      search: { maxTimeMs: 5000 },
      reminders: { enabled: true, maxAttempts: 3 },
      subscriptionsReconcile: { enabled: true },
      accountPurge: { enabled: true },
      dataExport: { enabled: true },
      documentRetention: { enabled: true },
      supportMail: { enabled: true },
      digest: { enabled: false },
    });
    expect(
      schedulerConfigFrom(
        testEnv({ ACCOUNT_PURGE_ENABLED: 'false', DATA_EXPORT_ENABLED: 'false' }),
      ),
    ).toMatchObject({ accountPurge: { enabled: false }, dataExport: { enabled: false } });
    expect(
      schedulerConfigFrom(testEnv({ DOCUMENT_RETENTION_ENABLED: 'false' })).documentRetention,
    ).toEqual({ enabled: false });
    expect(schedulerConfigFrom(testEnv({ SUPPORT_MAIL_JOB_ENABLED: 'false' })).supportMail).toEqual(
      {
        enabled: false,
      },
    );
    expect(
      schedulerConfigFrom(testEnv({ SUBSCRIPTIONS_RECONCILE_ENABLED: 'false' }))
        .subscriptionsReconcile,
    ).toEqual({ enabled: false });
  });

  it('SPEC-010 BR-010-05: terms enforcement is a flag, off by default, read as a boolean', () => {
    expect(testEnv().TERMS_ENFORCEMENT_ENABLED).toBe(false);
    expect(testEnv({ TERMS_ENFORCEMENT_ENABLED: 'true' }).TERMS_ENFORCEMENT_ENABLED).toBe(true);
    // z.stringbool(): the string "false" is false (z.coerce.boolean would read it as true).
    expect(testEnv({ TERMS_ENFORCEMENT_ENABLED: 'false' }).TERMS_ENFORCEMENT_ENABLED).toBe(false);
  });

  it('SPEC-010 BR-010-25: the legal gate flag is optional; unset it follows NODE_ENV', () => {
    expect(testEnv().LEGAL_GATE_ENFORCED).toBeUndefined();
    expect(testEnv({ LEGAL_GATE_ENFORCED: 'true' }).LEGAL_GATE_ENFORCED).toBe(true);
    // z.stringbool(): the string "false" is false.
    expect(testEnv({ LEGAL_GATE_ENFORCED: 'false' }).LEGAL_GATE_ENFORCED).toBe(false);
    expect(errorOf({ ...TEST_ENV, LEGAL_GATE_ENFORCED: 'maybe' })).toContain(
      'LEGAL_GATE_ENFORCED:',
    );
    // Unset: closed in production, open elsewhere. Set: it wins in both directions.
    expect(legalGateEnforced(testEnv({ ...VERTEX_TEST_ENV, NODE_ENV: 'production' }))).toBe(true);
    expect(legalGateEnforced(testEnv({ NODE_ENV: 'development' }))).toBe(false);
    expect(legalGateEnforced(testEnv({ NODE_ENV: 'test' }))).toBe(false);
    expect(
      legalGateEnforced(
        testEnv({ ...VERTEX_TEST_ENV, NODE_ENV: 'production', LEGAL_GATE_ENFORCED: 'false' }),
      ),
    ).toBe(false);
    expect(
      legalGateEnforced(testEnv({ NODE_ENV: 'development', LEGAL_GATE_ENFORCED: 'true' })),
    ).toBe(true);
  });

  it('SPEC-008 BR-008-23: the digest is off unless DIGEST_ENABLED says otherwise', () => {
    const key = 'fake-unsubscribe-key-of-32-bytes-or-more';

    expect(schedulerConfigFrom(testEnv()).digest).toEqual({ enabled: false });
    expect(
      schedulerConfigFrom(testEnv({ DIGEST_ENABLED: 'true', UNSUBSCRIBE_SECRET: key })).digest,
    ).toEqual({ enabled: true });
  });

  it('SPEC-008 BR-008-12: the digest is not switched on without the key of its unsubscribe link', () => {
    const message = errorOf({ ...TEST_ENV, DIGEST_ENABLED: 'true' });

    expect(message).toContain('UNSUBSCRIBE_SECRET: required when DIGEST_ENABLED is true');
    // The previous key opens old links only; it seals none.
    expect(
      errorOf({
        ...TEST_ENV,
        DIGEST_ENABLED: 'true',
        UNSUBSCRIBE_PREVIOUS_SECRET: 'fake-unsubscribe-key-of-32-bytes-or-more',
      }),
    ).toContain('UNSUBSCRIBE_SECRET: required when DIGEST_ENABLED is true');
    expect(testEnv({ DIGEST_ENABLED: 'false' }).UNSUBSCRIBE_SECRET).toBeUndefined();
  });

  it('SPEC-008 BR-008-27: a digest section shows 10 items unless set, between 1 and 50', () => {
    expect(businessConfigFrom(testEnv()).digest).toEqual({ sectionLimit: 10 });
    expect(businessConfigFrom(testEnv({ DIGEST_SECTION_LIMIT: '25' })).digest).toEqual({
      sectionLimit: 25,
    });
    for (const bad of ['0', '-1', '51', '2.5', 'ten']) {
      expect(errorOf({ ...TEST_ENV, DIGEST_SECTION_LIMIT: bad })).toContain(
        'DIGEST_SECTION_LIMIT:',
      );
    }
  });

  it('SPEC-010 BR-010-18: the document retention is 5 whole years unless set, never 0 or a fraction', () => {
    expect(businessConfigFrom(testEnv()).privacy.documentRetentionYears).toBe(5);
    expect(
      businessConfigFrom(testEnv({ DOCUMENT_RETENTION_YEARS: '6' })).privacy.documentRetentionYears,
    ).toBe(6);
    for (const bad of ['0', '-5', '5.5', 'five']) {
      expect(errorOf({ ...TEST_ENV, DOCUMENT_RETENTION_YEARS: bad })).toContain(
        'DOCUMENT_RETENTION_YEARS:',
      );
    }
  });

  it('SPEC-012: the Billing Portal configuration id is optional and read as is', () => {
    expect(testEnv().STRIPE_BILLING_PORTAL_CONFIGURATION_ID).toBeUndefined();
    expect(
      testEnv({ STRIPE_BILLING_PORTAL_CONFIGURATION_ID: 'bpc_test_1' })
        .STRIPE_BILLING_PORTAL_CONFIGURATION_ID,
    ).toBe('bpc_test_1');
  });

  it('maps the business settings (AR-43)', () => {
    expect(businessConfigFrom(testEnv())).toEqual({
      savedFilters: { maxPerUser: 10 },
      reminders: { maxPerUser: 50, maxCreatedPerDay: 50 },
      subscriptions: { graceDays: 10, refundWindowDays: 7 },
      matriculaLink: {
        rateLimit: 60,
        rateWindowMinutes: 60,
        originRateLimit: 60,
        originRateWindowMinutes: 60,
      },
      aiSearch: { rateLimit: 30, rateWindowMinutes: 60, maxLength: 500 },
      privacy: {
        accountPurgeMaxDays: 30,
        accountPurgeAlertDays: 25,
        exportTtlDays: 7,
        documentRetentionYears: 5,
      },
      import: {
        minRowRatio: 0.8,
        windowStartMinutes: 360,
        cutoffMinutes: 720,
        maxAttempts: 12,
        attemptSpacingMinutes: 30,
      },
      enrichment: {
        dailyPages: 300,
        dailyRequests: 2000,
        concurrency: 1,
        minPauseMs: 5000,
        maxStalenessDays: 7,
        failureBackoffDays: 1,
        maxConsecutiveFailures: 5,
        maxPhotos: 12,
        maxPhotoBytes: 5 * 1024 * 1024,
        maxDocumentBytes: 20 * 1024 * 1024,
      },
      calendar: { nationalHolidays: [] },
      digest: { sectionLimit: 10 },
    });
    expect(
      businessConfigFrom(
        testEnv({
          SAVED_FILTERS_MAX_PER_USER: '3',
          SUBSCRIPTION_GRACE_DAYS: '5',
          REFUND_WINDOW_DAYS: '14',
          ACCOUNT_PURGE_MAX_DAYS: '40',
          ACCOUNT_PURGE_ALERT_DAYS: '35',
          EXPORT_TTL_DAYS: '3',
          DOCUMENT_RETENTION_YEARS: '6',
        }),
      ),
    ).toEqual({
      savedFilters: { maxPerUser: 3 },
      reminders: { maxPerUser: 50, maxCreatedPerDay: 50 },
      subscriptions: { graceDays: 5, refundWindowDays: 14 },
      matriculaLink: {
        rateLimit: 60,
        rateWindowMinutes: 60,
        originRateLimit: 60,
        originRateWindowMinutes: 60,
      },
      aiSearch: { rateLimit: 30, rateWindowMinutes: 60, maxLength: 500 },
      privacy: {
        accountPurgeMaxDays: 40,
        accountPurgeAlertDays: 35,
        exportTtlDays: 3,
        documentRetentionYears: 6,
      },
      import: {
        minRowRatio: 0.8,
        windowStartMinutes: 360,
        cutoffMinutes: 720,
        maxAttempts: 12,
        attemptSpacingMinutes: 30,
      },
      enrichment: {
        dailyPages: 300,
        dailyRequests: 2000,
        concurrency: 1,
        minPauseMs: 5000,
        maxStalenessDays: 7,
        failureBackoffDays: 1,
        maxConsecutiveFailures: 5,
        maxPhotos: 12,
        maxPhotoBytes: 5 * 1024 * 1024,
        maxDocumentBytes: 20 * 1024 * 1024,
      },
      calendar: { nationalHolidays: [] },
      digest: { sectionLimit: 10 },
    });
  });

  it('BR-010-15: the purge alert may not come after the legal ceiling', () => {
    expect(errorOf({ ...TEST_ENV, ACCOUNT_PURGE_ALERT_DAYS: '31' })).toContain(
      'ACCOUNT_PURGE_ALERT_DAYS: must not be more than ACCOUNT_PURGE_MAX_DAYS',
    );
    expect(testEnv({ ACCOUNT_PURGE_ALERT_DAYS: '30' }).ACCOUNT_PURGE_ALERT_DAYS).toBe(30);
    expect(
      testEnv({ ACCOUNT_PURGE_MAX_DAYS: '60', ACCOUNT_PURGE_ALERT_DAYS: '45' })
        .ACCOUNT_PURGE_ALERT_DAYS,
    ).toBe(45);
  });

  it('maps the R2 settings', () => {
    expect(r2ConfigFrom(testEnv())).toEqual({
      accountId: TEST_ENV.CLOUDFLARE_ACCOUNT_ID,
      accessKeyId: TEST_ENV.R2_ACCESS_KEY_ID,
      secretAccessKey: TEST_ENV.R2_SECRET_ACCESS_KEY,
      bucket: TEST_ENV.R2_BUCKET,
      publicUrl: TEST_ENV.R2_PUBLIC_URL,
    });
  });

  it('SC-18: maps the private bucket when it is set', () => {
    expect(r2ConfigFrom(testEnv({ R2_PRIVATE_BUCKET: 'test-private-bucket' }))).toMatchObject({
      bucket: TEST_ENV.R2_BUCKET,
      privateBucket: 'test-private-bucket',
    });
  });
});

describe('the detail-collection budget (SPEC-004 BR-004-18, SC-24)', () => {
  it('defaults to a slow, single, spaced collection', () => {
    expect(testEnv()).toMatchObject({
      ENRICHMENT_DAILY_PAGES: 300,
      ENRICHMENT_DAILY_REQUESTS: 2000,
      ENRICHMENT_CONCURRENCY: 1,
      ENRICHMENT_MIN_PAUSE_MS: 5000,
      ENRICHMENT_MAX_STALENESS_DAYS: 7,
      ENRICHMENT_FAILURE_BACKOFF_DAYS: 1,
      ENRICHMENT_MAX_CONSECUTIVE_FAILURES: 5,
    });
  });

  it('refuses more than 4 requests in flight', () => {
    expect(testEnv({ ENRICHMENT_CONCURRENCY: '4' }).ENRICHMENT_CONCURRENCY).toBe(4);
    expect(errorOf({ ...TEST_ENV, ENRICHMENT_CONCURRENCY: '5' })).toContain(
      'ENRICHMENT_CONCURRENCY',
    );
    expect(errorOf({ ...TEST_ENV, ENRICHMENT_CONCURRENCY: '0' })).toContain(
      'ENRICHMENT_CONCURRENCY',
    );
  });

  it('refuses a pause shorter than one second', () => {
    expect(testEnv({ ENRICHMENT_MIN_PAUSE_MS: '1000' }).ENRICHMENT_MIN_PAUSE_MS).toBe(1000);
    expect(errorOf({ ...TEST_ENV, ENRICHMENT_MIN_PAUSE_MS: '999' })).toContain(
      'ENRICHMENT_MIN_PAUSE_MS',
    );
  });

  it('refuses a zero or fractional budget and a zero staleness bound', () => {
    for (const name of [
      'ENRICHMENT_DAILY_PAGES',
      'ENRICHMENT_DAILY_REQUESTS',
      'ENRICHMENT_MAX_STALENESS_DAYS',
      'ENRICHMENT_FAILURE_BACKOFF_DAYS',
      'ENRICHMENT_MAX_CONSECUTIVE_FAILURES',
      'ENRICHMENT_MAX_PHOTOS',
    ]) {
      expect(errorOf({ ...TEST_ENV, [name]: '0' })).toContain(name);
      expect(errorOf({ ...TEST_ENV, [name]: '1.5' })).toContain(name);
    }
  });

  it('bounds the photo count and the file sizes', () => {
    expect(errorOf({ ...TEST_ENV, ENRICHMENT_MAX_PHOTOS: '31' })).toContain(
      'ENRICHMENT_MAX_PHOTOS',
    );
    expect(errorOf({ ...TEST_ENV, ENRICHMENT_MAX_PHOTO_BYTES: '20971521' })).toContain(
      'ENRICHMENT_MAX_PHOTO_BYTES',
    );
    expect(errorOf({ ...TEST_ENV, ENRICHMENT_MAX_DOCUMENT_BYTES: '104857601' })).toContain(
      'ENRICHMENT_MAX_DOCUMENT_BYTES',
    );
  });
});

describe('BR-010-27 (#379): the WhatsApp key is optional until the channel exists (SPEC-025)', () => {
  it('boots without it, or with it empty, in every environment', () => {
    for (const NODE_ENV of ['development', 'test', 'production']) {
      for (const value of [undefined, '']) {
        // testEnv() runs validateEnv and adds the provider production requires (SC-30).
        expect(testEnv({ NODE_ENV, WHATSAPP_API_KEY: value }).WHATSAPP_API_KEY).toBeUndefined();
      }
    }
  });

  it('reads a key unchanged', () => {
    expect(testEnv({ WHATSAPP_API_KEY: 'chave-ficticia' }).WHATSAPP_API_KEY).toBe('chave-ficticia');
  });
});

describe('SPEC-008 (#8): the mail settings, both optional', () => {
  it('are unset by default: no configuration set and no send-rate limit', () => {
    expect(testEnv().MAIL_CONFIGURATION_SET).toBeUndefined();
    expect(testEnv().MAIL_MAX_PER_SECOND).toBeUndefined();
    // As the deploy writes an unset variable: empty.
    const empty = testEnv({ MAIL_CONFIGURATION_SET: '', MAIL_MAX_PER_SECOND: '' });
    expect(empty.MAIL_CONFIGURATION_SET).toBeUndefined();
    expect(empty.MAIL_MAX_PER_SECOND).toBeUndefined();
  });

  it('read a configuration set name and a whole rate per second', () => {
    const env = testEnv({ MAIL_CONFIGURATION_SET: 'farol-mail_1', MAIL_MAX_PER_SECOND: '14' });
    expect(env.MAIL_CONFIGURATION_SET).toBe('farol-mail_1');
    expect(env.MAIL_MAX_PER_SECOND).toBe(14);
  });

  it('refuse a name that could not be a header value, and a rate that is not 1 to 1000', () => {
    for (const name of ['with space', 'x\r\nBcc: a@example.test', 'a'.repeat(65)]) {
      expect(errorOf({ ...TEST_ENV, MAIL_CONFIGURATION_SET: name })).toContain(
        'MAIL_CONFIGURATION_SET:',
      );
    }
    for (const rate of ['0', '1.5', '-1', '1001', 'muitos']) {
      expect(errorOf({ ...TEST_ENV, MAIL_MAX_PER_SECOND: rate })).toContain('MAIL_MAX_PER_SECOND:');
    }
  });
});
