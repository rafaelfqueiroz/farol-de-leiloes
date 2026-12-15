import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type { AppConfigService } from '../config/env.js';

/**
 * SC-04 / SPEC-008: a per-ACCOUNT limit on the alert switch of a saved filter, the one route of the
 * module that reads the catalogue (to baseline the properties already matching, BR-008-15). The key
 * is the account, not the address. 60 a minute is far above a person's use.
 */
/**
 * SC-04 / SPEC-008 BR-008-15: the alert switch alone has a much lower per-account limit, 10 a
 * minute, because each "on" reads the whole catalogue (`findMatchingCodes`, no limit) and writes a
 * baseline of up to about 1 MB; toggling on and off in a loop would otherwise cost that 60 times a
 * minute. A person switches alerts a few times a day. It replaces the module default on that route.
 */
export const SAVED_FILTER_ALERTS_RATE_LIMIT = { limit: 10, ttl: 60 * 1000 } as const;

export const SAVED_FILTERS_RATE_LIMIT = { limit: 60, ttl: 60 * 1000 } as const;

export function savedFiltersThrottlerOptions(config: AppConfigService): ThrottlerModuleOptions {
  const isTest = config.get('NODE_ENV', { infer: true }) === 'test';
  return {
    throttlers: [{ name: 'default', ...SAVED_FILTERS_RATE_LIMIT }],
    // Specs call the routes far past a person's rate; the limit has its own spec that runs with
    // another NODE_ENV.
    skipIf: () => isTest,
  };
}

export const SavedFiltersThrottlerModule = ThrottlerModule.forRootAsync({
  inject: [ConfigService],
  useFactory: savedFiltersThrottlerOptions,
});

/** The throttler keyed by the authenticated account (falling back to the address, never blank). */
@Injectable()
export class SavedFiltersAccountThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req['user'] as { userId?: unknown } | undefined;
    const ip = typeof req['ip'] === 'string' ? req['ip'] : 'unknown';
    return Promise.resolve(typeof user?.userId === 'string' ? `account:${user.userId}` : ip);
  }

  /** One counter per account across the alert switch (the default key adds the handler). */
  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `saved-filters-${name}-${tracker}`;
  }
}
