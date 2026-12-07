import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type { AppConfigService } from '../config/env.js';

/**
 * SC-04: a per-ACCOUNT limit on the routes that write reminders (schedule, change), like the other
 * account write routes. The key is the account, not the address; the one counter covers both
 * routes. 60 a minute is far above a person's use.
 */
export const REMINDERS_RATE_LIMIT = { limit: 60, ttl: 60 * 1000 } as const;

export function remindersThrottlerOptions(config: AppConfigService): ThrottlerModuleOptions {
  const isTest = config.get('NODE_ENV', { infer: true }) === 'test';
  return {
    throttlers: [{ name: 'default', ...REMINDERS_RATE_LIMIT }],
    // Specs call the routes far past a person's rate; the limit has its own spec that runs with
    // another NODE_ENV.
    skipIf: () => isTest,
  };
}

export const RemindersThrottlerModule = ThrottlerModule.forRootAsync({
  inject: [ConfigService],
  useFactory: remindersThrottlerOptions,
});

/** The throttler keyed by the authenticated account (falling back to the address, never blank). */
@Injectable()
export class RemindersAccountThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req['user'] as { userId?: unknown } | undefined;
    const ip = typeof req['ip'] === 'string' ? req['ip'] : 'unknown';
    return Promise.resolve(typeof user?.userId === 'string' ? `account:${user.userId}` : ip);
  }

  /** One counter per account across the reminder write routes (the default key adds the handler). */
  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `reminders-${name}-${tracker}`;
  }
}
