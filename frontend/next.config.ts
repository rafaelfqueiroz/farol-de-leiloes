import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { cspHeaderName } from './lib/env';
import { contentSecurityPolicy } from './lib/security-headers';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

// This directory. The root package-lock.json (hook tooling only) would otherwise make Next infer
// the repository root as the workspace root and nest the standalone output under `frontend/`.
const projectRoot = import.meta.dirname;

const nextConfig: NextConfig = {
  // The Docker image (frontend/Dockerfile, DEVELOPMENT §12) runs `.next/standalone/server.js`.
  output: 'standalone',
  outputFileTracingRoot: projectRoot,
  turbopack: { root: projectRoot },
  experimental: {
    // SPEC-003 BR-003-06/07 (#145): fewer, larger first-load chunks. On the reference profile
    // (4G, 170 ms round trip) a page's ~26 default chunks queue on six HTTP/1.1 connections and
    // the round trips cost more than the bytes; at most 4 per chunk group, merged up to 150 kB,
    // gives 14 on search and less code in total. Measured with `npm run test:perf` (TESTING §10).
    turbopackChunking: { maxChunkCountPerGroup: 4, minChunkSize: 150_000 },
  },
  // SPEC-005 (#5): favourites left the search page for their own route; the old address is kept
  // working for bookmarks. Permanent (308), and only for the exact `view=favorites` query.
  async redirects() {
    return [
      {
        source: '/search',
        has: [{ type: 'query', key: 'view', value: 'favorites' }],
        destination: '/favorites',
        permanent: true,
      },
    ];
  },
  // SC-17: applies to every route, including static assets and BFF responses.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: cspHeaderName, value: contentSecurityPolicy() },
          // SC-17: host-only until every subdomain's HTTPS support has been audited.
          { key: 'Strict-Transport-Security', value: 'max-age=15552000' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      // SC-15: the addresses of an unsubscribe link (SPEC-008) and the pages of the recovery and
      // confirmation links (SPEC-001) send no referrer and are not indexed; a later entry wins for
      // the same header.
      ...[
        '/avisos/cancelar',
        '/api/unsubscribe/:path*',
        '/reset-password/:token',
        '/verify-email/:token',
      ].map((source) => ({
        source,
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      })),
    ];
  },
};

export default withNextIntl(nextConfig);
