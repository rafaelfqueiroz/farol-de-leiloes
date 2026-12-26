// AR-47, SC-15, TS-07: nothing personal survives the scrubber. Every value below is fake (TS-27).
import type { Breadcrumb, ErrorEvent } from '@sentry/nextjs';
import { describe, expect, it } from 'vitest';
import { scrubBreadcrumb, scrubEvent, stripQuery } from './sentry-scrubber';
import { sentryOptions } from './sentry-options';

const FAKE = [
  'fake.person@example.test',
  '000.000.000-00',
  'fake-session-token',
  'fake-body-secret',
  'fake-query-value',
  'fake-console-text',
  'fake-header-value',
  'fake-user-id',
];

function pii(): ErrorEvent {
  return {
    type: undefined,
    message: 'handled',
    user: { id: 'fake-user-id', email: 'fake.person@example.test', ip_address: '203.0.113.9' },
    request: {
      method: 'POST',
      url: 'https://site.test/api/auth/login?email=fake.person@example.test&q=fake-query-value#frag',
      query_string: 'email=fake.person@example.test',
      cookies: { session: 'fake-session-token' },
      headers: { authorization: 'Bearer fake-header-value' },
      data: { cpf: '000.000.000-00', note: 'fake-body-secret' },
    },
    breadcrumbs: [
      { category: 'console', message: 'fake-console-text fake.person@example.test' },
      {
        category: 'fetch',
        type: 'http',
        level: 'info',
        timestamp: 1,
        message: 'fake-body-secret',
        data: {
          url: '/api/x?token=fake-session-token',
          method: 'GET',
          status_code: 200,
          request_body: 'fake-body-secret',
          response_body: '000.000.000-00',
          reason: 'fake-header-value',
        },
      },
      {
        category: 'navigation',
        data: { from: '/a?email=fake.person@example.test', to: '/b?q=fake-query-value#x' },
      },
      { category: 'ui.click', message: 'div > button' },
    ],
  };
}

describe('scrubEvent', () => {
  it('leaves none of the fake personal data anywhere in the event', () => {
    const json = JSON.stringify(scrubEvent(pii()));
    for (const value of FAKE) expect(json).not.toContain(value);
  });

  it('drops the user, the request body, cookies, headers and query string', () => {
    const event = scrubEvent(pii());
    expect(event.user).toBeUndefined();
    expect(event.request).toEqual({ method: 'POST', url: 'https://site.test/api/auth/login' });
  });

  it('drops console breadcrumbs and keeps only structural fields of the others', () => {
    const crumbs = scrubEvent(pii()).breadcrumbs;
    expect(crumbs).toEqual([
      {
        category: 'fetch',
        type: 'http',
        level: 'info',
        timestamp: 1,
        data: { url: '/api/x', method: 'GET', status_code: 200 },
      },
      { category: 'navigation', data: { from: '/a', to: '/b' } },
      { category: 'ui.click' },
    ]);
  });

  it('handles an event with no request, user or breadcrumbs', () => {
    expect(scrubEvent({ type: undefined, message: 'x' })).toEqual({
      type: undefined,
      message: 'x',
    });
  });

  it('handles a request with no method or url', () => {
    expect(scrubEvent({ type: undefined, request: { data: 'fake-body-secret' } }).request).toEqual(
      {},
    );
  });
});

describe('scrubBreadcrumb', () => {
  it('drops console breadcrumbs', () => {
    expect(scrubBreadcrumb({ category: 'console', message: 'fake-console-text' })).toBeNull();
  });

  it('keeps a bare breadcrumb bare', () => {
    expect(scrubBreadcrumb({} as Breadcrumb)).toEqual({});
  });

  it('ignores non-string urls and non-scalar methods or statuses', () => {
    const crumb = { data: { url: 42, method: { a: 1 }, status_code: 'bad' } } as Breadcrumb;
    expect(scrubBreadcrumb(crumb)).toEqual({ data: { status_code: 'bad' } });
  });
});

describe('stripQuery', () => {
  it('cuts the query and the fragment', () => {
    expect(stripQuery('/a?b=1')).toBe('/a');
    expect(stripQuery('/a#frag')).toBe('/a');
    expect(stripQuery('/a')).toBe('/a');
  });

  it('drops anything that is not a string', () => {
    expect(stripQuery(undefined)).toBeUndefined();
    expect(stripQuery(1)).toBeUndefined();
  });
});

describe('sentryOptions', () => {
  it('is inert without a DSN and under test, and never sends PII or traces', () => {
    const options = sentryOptions(undefined);
    expect(options.enabled).toBe(false);
    expect(sentryOptions('https://key@o0.ingest.sentry.io/1').enabled).toBe(false); // NODE_ENV=test
    expect(options.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    });
    expect(options.tracesSampleRate).toBe(0);
  });

  it('wires the scrubbers', () => {
    const options = sentryOptions(undefined);
    expect(options.beforeSend(pii()).user).toBeUndefined();
    expect(options.beforeBreadcrumb({ category: 'console' })).toBeNull();
  });
});

// SPEC-008 (#8, SC-15): an unsubscribe link's token is a capability in a URL.
describe('the token of an unsubscribe link', () => {
  const token = 'Ab1_-'.repeat(12).slice(0, 56);

  it('leaves no part of an event: request, contexts, transaction, exception or breadcrumbs', () => {
    const scrubbed = scrubEvent({
      type: undefined,
      request: { method: 'POST', url: `https://farol.example.test/api/unsubscribe/${token}` },
      transaction: `POST /api/unsubscribe/${token}`,
      contexts: { nextjs: { request_path: `/api/unsubscribe/${token}`, route_type: 'route' } },
      exception: {
        values: [{ type: 'Error', value: `failed on /avisos/cancelar#${token}` }],
      },
      breadcrumbs: [{ category: 'fetch', data: { url: `/api/unsubscribe/${token}` } }],
    });

    expect(JSON.stringify(scrubbed)).not.toContain(token);
    expect(scrubbed.request?.url).toBe('https://farol.example.test/api/unsubscribe/[redacted]');
    expect(scrubbed.contexts?.nextjs).toEqual({
      request_path: '/api/unsubscribe/[redacted]',
      route_type: 'route',
    });
  });

  it('keeps the short names of the page’s own routes', () => {
    expect(stripQuery('/api/unsubscribe/status')).toBe('/api/unsubscribe/status');
    expect(scrubBreadcrumb({ data: { url: `/api/unsubscribe/${token}` } })?.data).toEqual({
      url: '/api/unsubscribe/[redacted]',
    });
  });
});

// SPEC-008 (#8, SC-15): a path may arrive with characters of the token percent-encoded.
describe('the token of an unsubscribe link with a percent-encoded character', () => {
  it.each([
    ['near the start', `ab_${'c'.repeat(53)}`],
    ['near the end', `${'c'.repeat(53)}_de`],
  ])('is redacted whole: %s', (_label, token) => {
    expect(token).toHaveLength(56);
    const path = `/api/unsubscribe/${token.replaceAll('_', '%5F')}`;

    const scrubbed = scrubEvent({
      type: undefined,
      transaction: `POST ${path}`,
      contexts: { nextjs: { request_path: path } },
    });

    expect(scrubbed.transaction).toBe('POST /api/unsubscribe/[redacted]');
    expect(scrubbed.contexts?.nextjs).toEqual({ request_path: '/api/unsubscribe/[redacted]' });
  });
});

// SC-15: the recovery and confirmation links hold their token in the page's path. The token is 64
// hexadecimal characters (account-token.service.ts).
describe.each(['reset-password', 'verify-email'])('the token of a /%s link', (route) => {
  const token = 'ab12cd34'.repeat(8);
  const forms = [
    ['plain', token],
    ['percent-encoded', token.replaceAll('a', '%61')],
  ];

  it.each(forms)('leaves no part of an event, %s', (_form, written) => {
    const address = `https://farol.example.test/${route}/${written}`;
    const scrubbed = scrubEvent({
      type: undefined,
      request: { method: 'GET', url: address },
      transaction: `GET /${route}/${written}`,
      contexts: { nextjs: { request_path: `/${route}/${written}` } },
      exception: { values: [{ type: 'Error', value: `failed on ${address}` }] },
      breadcrumbs: [
        { category: 'fetch', data: { url: `/${route}/${written}` } },
        { category: 'navigation', data: { from: `/${route}/${written}`, to: address } },
      ],
    });

    expect(JSON.stringify(scrubbed)).not.toContain(written);
    expect(scrubbed.request?.url).toBe(`https://farol.example.test/${route}/[redacted]`);
    expect(scrubbed.transaction).toBe(`GET /${route}/[redacted]`);
    expect(scrubbed.breadcrumbs?.map((crumb) => crumb.data)).toEqual([
      { url: `/${route}/[redacted]` },
      { from: `/${route}/[redacted]`, to: `https://farol.example.test/${route}/[redacted]` },
    ]);
  });

  it.each([
    ['a trailing slash', '/', '/'],
    ['a query', '?utm=1', ''],
    ['a slash and a query', '/?utm=1', '/'],
  ])('is taken out of an address with %s', (_shape, suffix, kept) => {
    expect(stripQuery(`/${route}/${token}${suffix}`)).toBe(`/${route}/[redacted]${kept}`);
  });

  it('leaves the page, the API addresses and the dynamic route’s chunk', () => {
    for (const address of [
      `/${route}`,
      `/api/auth/${route}`,
      `/_next/static/chunks/app/${route}/%5Btoken%5D/page-0123456789abcdef.js`,
    ]) {
      expect(stripQuery(address)).toBe(address);
    }
  });
});
