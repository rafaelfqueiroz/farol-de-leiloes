// @vitest-environment node
import { describe, expect, it } from 'vitest';
import config from './next.config';

describe('SC-17 Next response headers', () => {
  it('protects every route, including BFF and static responses', async () => {
    const routes = await config.headers?.();
    expect(routes?.[0]?.source).toBe('/:path*');
    expect(routes?.[0]?.headers).toEqual(
      expect.arrayContaining([
        {
          key: 'Content-Security-Policy',
          value: expect.stringContaining("frame-ancestors 'none'"),
        },
        { key: 'Strict-Transport-Security', value: 'max-age=15552000' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ]),
    );
  });
});

describe('SPEC-008 unsubscribe addresses', () => {
  // later entries win for the same header, so these override the site-wide referrer policy
  it.each(['/avisos/cancelar', '/api/unsubscribe/:path*'])(
    'sends no referrer and asks not to be indexed on %s',
    async (source) => {
      const routes = await config.headers?.();
      const rule = routes?.slice(1).find((route) => route.source === source);

      expect(rule?.headers).toEqual([
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      ]);
    },
  );
});

// SC-15: the address of a recovery or confirmation link carries its token
describe('SPEC-001 recovery and confirmation link pages', () => {
  it.each(['/reset-password/:token', '/verify-email/:token'])(
    'sends no referrer and asks not to be indexed on %s',
    async (source) => {
      const routes = await config.headers?.();
      const rule = routes?.slice(1).find((route) => route.source === source);

      expect(rule?.headers).toEqual([
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      ]);
    },
  );
});

describe('SPEC-005 retired favourites address', () => {
  it('sends /search?view=favorites to /favorites permanently, and nothing else', async () => {
    const rules = await config.redirects?.();
    expect(rules).toEqual([
      {
        source: '/search',
        has: [{ type: 'query', key: 'view', value: 'favorites' }],
        destination: '/favorites',
        permanent: true,
      },
    ]);
  });
});

// SPEC-003 BR-003-06/07 (#145): on the reference profile (4G, 170 ms round trip) each first-load
// script is a request, and an HTTP/1.1 origin serves six at a time: about 26 small chunks per page
// cost more round trips than their bytes. Fewer, larger chunks (14 on search) measured faster.
describe('SPEC-003 first-load chunking', () => {
  it('merges the client chunks of a page into a few larger ones', () => {
    expect(config.experimental?.turbopackChunking).toEqual({
      maxChunkCountPerGroup: 4,
      minChunkSize: 150_000,
    });
  });
});
