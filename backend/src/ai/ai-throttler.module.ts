import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigModule, ConfigService, type ConfigType } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import businessConfig from '../config/business.config.js';
import type { AppConfigService } from '../config/env.js';
import { DomainError } from '../common/errors/domain-error.js';

/**
 * #220, PRD D-64, SPEC-006 BR-006-11 (SC-04): each natural-language search is a paid model call, so
 * every account that may use it has its own limit per window, configurable (AI_SEARCH_RATE_LIMIT
 * requests in AI_SEARCH_RATE_WINDOW_MINUTES, default 30 an hour, AR-43). It is per ACCOUNT, not per
 * address: behind the BFF every visitor shares one address, and one account must not be able to
 * spend another's share. The counter is in memory, per process: with one instance today (hosting
 * #40) the limit is exact, and it multiplies with the number of instances.
 */
export function aiSearchThrottlerOptions(
  config: ConfigType<typeof businessConfig>,
  isTest: boolean,
): ThrottlerModuleOptions {
  return {
    throttlers: [
      {
        name: 'default',
        limit: config.aiSearch.rateLimit,
        ttl: config.aiSearch.rateWindowMinutes * 60 * 1000,
      },
    ],
    // Specs call the route far past a person's rate; the limit has its own integration spec, run
    // with another NODE_ENV.
    skipIf: () => isTest,
  };
}

export const AiThrottlerModule = ThrottlerModule.forRootAsync({
  imports: [ConfigModule.forFeature(businessConfig)],
  inject: [businessConfig.KEY, ConfigService],
  useFactory: (config: ConfigType<typeof businessConfig>, env: AppConfigService) =>
    aiSearchThrottlerOptions(config, env.get('NODE_ENV', { infer: true }) === 'test'),
});

/**
 * The throttler keyed by the authenticated account. With no authenticated user it fails closed
 * (SC-07, 401) rather than sharing one address-wide counter.
 */
@Injectable()
export class AiSearchThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req['user'] as { userId?: unknown } | undefined;
    if (typeof user?.userId !== 'string') throw new DomainError('UNAUTHENTICATED');
    return Promise.resolve(`account:${user.userId}`);
  }

  /** One counter per account for the AI search (the default key adds the handler). */
  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `ai-search-${name}-${tracker}`;
  }
}
