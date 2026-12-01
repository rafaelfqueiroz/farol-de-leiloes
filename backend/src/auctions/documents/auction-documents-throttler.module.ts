import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigModule, ConfigService, type ConfigType } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import { DomainError } from '../../common/errors/domain-error.js';
import businessConfig from '../../config/business.config.js';
import type { AppConfigService } from '../../config/env.js';

/**
 * SPEC-005 BR-005-28 (PRD D-65), SPEC-004 BR-004-22 (SC-04, SC-18): any signed-in account with a
 * confirmed e-mail may open a matrícula, and each call signs a URL for a private file, so two limits
 * apply and a request is refused when either is spent:
 *  - `default`: per ACCOUNT, MATRICULA_LINK_RATE_LIMIT requests in MATRICULA_LINK_RATE_WINDOW_MINUTES
 *    (60 an hour by default, AR-43), so one account cannot spend another's share;
 *  - `origin`: per client ADDRESS, MATRICULA_LINK_ORIGIN_RATE_LIMIT in
 *    MATRICULA_LINK_ORIGIN_RATE_WINDOW_MINUTES (60 an hour by default), whatever the accounts behind
 *    it: many accounts from one address cannot multiply the allowance. The address is `req.ip`, the
 *    real client behind Caddy and the BFF because of TRUST_PROXY_HOPS (app.setup.ts), which the BFF
 *    feeds with a validated X-Forwarded-For.
 * The counters are in memory, per process (hosting #40: one instance, so the limits are exact; they
 * multiply with the instances).
 *
 * AuctionsModule imports this one throttler module; the public search routes take the stock guard,
 * override the `default` limit with `@Throttle` and opt out of `origin` with
 * `@SkipThrottle({ origin: true })` (search-rate-limit.ts), so their limits are the search's alone.
 */
/** The name of the per-address throttler; the search routes skip it. */
export const ORIGIN_THROTTLER = 'origin';

export function auctionDocumentsThrottlerOptions(
  config: ConfigType<typeof businessConfig>,
  isTest: boolean,
): ThrottlerModuleOptions {
  return {
    throttlers: [
      {
        name: 'default',
        limit: config.matriculaLink.rateLimit,
        ttl: config.matriculaLink.rateWindowMinutes * 60 * 1000,
      },
      {
        name: ORIGIN_THROTTLER,
        limit: config.matriculaLink.originRateLimit,
        ttl: config.matriculaLink.originRateWindowMinutes * 60 * 1000,
      },
    ],
    skipIf: () => isTest, // the limit has its own spec that runs with another NODE_ENV
  };
}

export const AuctionDocumentsThrottlerModule = ThrottlerModule.forRootAsync({
  imports: [ConfigModule.forFeature(businessConfig)],
  inject: [businessConfig.KEY, ConfigService],
  useFactory: (config: ConfigType<typeof businessConfig>, env: AppConfigService) =>
    auctionDocumentsThrottlerOptions(config, env.get('NODE_ENV', { infer: true }) === 'test'),
});

/**
 * The throttler keyed by the authenticated account (`default`) and by the client address
 * (`origin`). With no authenticated user it fails closed (SC-07, 401) rather than sharing one
 * address-wide counter.
 */
@Injectable()
export class MatriculaLinkThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req['user'] as { userId?: unknown } | undefined;
    if (typeof user?.userId !== 'string') throw new DomainError('UNAUTHENTICATED');
    return Promise.resolve(`account:${user.userId}`);
  }

  /**
   * One counter per account and one per address for the matrícula link (the default key adds the
   * handler). The address key is built from the request, whatever the tracker says.
   */
  protected override generateKey(context: ExecutionContext, tracker: string, name: string): string {
    if (name === ORIGIN_THROTTLER) {
      const req = context.switchToHttp().getRequest<{ ip?: string }>();
      return `matricula-link-${name}-${normaliseAddress(req.ip)}`;
    }
    return `matricula-link-${name}-${tracker}`;
  }
}

/** `::ffff:203.0.113.7` and `203.0.113.7` are one client; no address counts as one shared bucket. */
export function normaliseAddress(ip: string | undefined): string {
  return (ip ?? 'unknown').replace(/^::ffff:/i, '').toLowerCase();
}
