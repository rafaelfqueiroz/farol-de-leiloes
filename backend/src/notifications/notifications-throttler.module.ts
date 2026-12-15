import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type { AppConfigService } from '../config/env.js';

/** SC-04: a per-ACCOUNT limit on the route that writes notification preferences. */
export const NOTIFICATIONS_RATE_LIMIT = { limit: 30, ttl: 60 * 1000 } as const;

export function notificationsThrottlerOptions(config: AppConfigService): ThrottlerModuleOptions {
  const isTest = config.get('NODE_ENV', { infer: true }) === 'test';
  return {
    throttlers: [{ name: 'default', ...NOTIFICATIONS_RATE_LIMIT }],
    skipIf: () => isTest,
  };
}

export const NotificationsThrottlerModule = ThrottlerModule.forRootAsync({
  inject: [ConfigService],
  useFactory: notificationsThrottlerOptions,
});

/** The throttler keyed by the authenticated account (falling back to the address, never blank). */
@Injectable()
export class NotificationsAccountThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req['user'] as { userId?: unknown } | undefined;
    const ip = typeof req['ip'] === 'string' ? req['ip'] : 'unknown';
    return Promise.resolve(typeof user?.userId === 'string' ? `account:${user.userId}` : ip);
  }

  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `notification-preferences-${name}-${tracker}`;
  }
}
