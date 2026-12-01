/**
 * SPEC-005 (SC-04): the per-origin limit of the public search and its options lists, a flood
 * guard only: every search computes over the active set, so one script must not saturate the
 * shared database. 300 a minute is far above a person filtering and paging by hand (a page a
 * second). The origin is `req.ip`, the real client behind Caddy and the BFF because of
 * TRUST_PROXY_HOPS (app.setup.ts), as for the plans listing.
 *
 * AuctionsModule imports one throttler module, the matrícula link's (per account and per address,
 * 60 an hour each by default, switched off under NODE_ENV=test); these routes take its guard,
 * override the limit of the `default` throttler with `@Throttle({ default: SEARCH_RATE_LIMIT })`
 * and skip the matrícula link's `origin` throttler with `@SkipThrottle({ origin: true })`. The count is per route and origin.
 */
export const SEARCH_RATE_LIMIT = { limit: 300, ttl: 60 * 1000 } as const;
