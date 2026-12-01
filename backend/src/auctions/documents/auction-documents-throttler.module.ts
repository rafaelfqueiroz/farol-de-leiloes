import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigModule, ConfigService, type ConfigType } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import { DomainError } from '../../common/errors/domain-error.js';
import businessConfig from '../../config/business.config.js';
import type { AppConfigService } from '../../config/env.js';

/**
 * SPEC-005 BR-005-28 (PRD D-65), SPEC-004 BR-004-22 (SC-04, SC-18): any signed-in account may open
 * a matrícula, and each call signs a URL for a private file, so every account has its own limit per
 * window, configurable (MATRICULA_LINK_RATE_LIMIT requests in MATRICULA_LINK_RATE_WINDOW_MINUTES,
 * default 60 an hour, AR-43). It is per ACCOUNT, not per address: behind the BFF every visitor
 * shares one address, and one account must not spend another's share. The counter is in memory, per
 * process (hosting #40: one instance, so the limit is exact; it multiplies with the instances).
 *
 * AuctionsModule imports this one throttler module; the public search routes take the stock guard
 * and override the `default` limit with `@Throttle` (search-rate-limit.ts), so this module's limit
 * is the matrícula link's alone.
 */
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
 * The throttler keyed by the authenticated account. With no authenticated user it fails closed
 * (SC-07, 401) rather than sharing one address-wide counter.
 */
@Injectable()
export class MatriculaLinkThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req['user'] as { userId?: unknown } | undefined;
    if (typeof user?.userId !== 'string') throw new DomainError('UNAUTHENTICATED');
    return Promise.resolve(`account:${user.userId}`);
  }

  /** One counter per account for the matrícula link (the default key adds the handler). */
  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `matricula-link-${name}-${tracker}`;
  }
}
