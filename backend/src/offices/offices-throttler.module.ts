import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type { AppConfigService } from '../config/env.js';

/**
 * SC-04: removing a member, leaving, and answering, cancelling or dismissing a request about the
 * ownership, per ACCOUNT, in one counter. Each one is a transaction that takes the office's turn. 30 a
 * minute is far above what a person does. The module's default.
 */
export const OFFICE_MEMBERS_RATE_LIMIT = { limit: 30, ttl: 60 * 1000 } as const;

/**
 * SC-04: renaming the office, per ACCOUNT, in a counter of its own. Much lower, because each rename is
 * recorded for good in `offices.renames` (BR-011-07), so a loop would make the office grow.
 */
export const OFFICE_RENAME_RATE_LIMIT = { limit: 10, ttl: 60 * 60 * 1000 } as const;

/**
 * SC-04: asking a colleague to take the office over, per ACCOUNT, in a counter of its own. Lower,
 * because each one may send an e-mail: one that surely did not go out does not count for the 24 hours of
 * BR-011-39, and this is what stops a loop of them.
 */
export const OFFICE_OWNER_REQUEST_RATE_LIMIT = { limit: 10, ttl: 60 * 60 * 1000 } as const;

export function officesThrottlerOptions(config: AppConfigService): ThrottlerModuleOptions {
  const isTest = config.get('NODE_ENV', { infer: true }) === 'test';
  return {
    throttlers: [{ name: 'default', ...OFFICE_MEMBERS_RATE_LIMIT }],
    // Specs call the routes far past a person's rate; the limits have their own spec that runs with
    // another NODE_ENV.
    skipIf: () => isTest,
  };
}

export const OfficesThrottlerModule = ThrottlerModule.forRootAsync({
  inject: [ConfigService],
  useFactory: officesThrottlerOptions,
});

/** The throttler keyed by the authenticated account (falling back to the address, never blank). */
@Injectable()
export class OfficeMembersThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req['user'] as { userId?: unknown } | undefined;
    const ip = typeof req['ip'] === 'string' ? req['ip'] : 'unknown';
    return Promise.resolve(typeof user?.userId === 'string' ? `account:${user.userId}` : ip);
  }

  /** One counter per account across the routes behind the guard (the default key adds the handler). */
  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `office-members-${name}-${tracker}`;
  }
}

/** Behind `@Throttle({ default: OFFICE_RENAME_RATE_LIMIT })`. */
@Injectable()
export class OfficeRenameThrottlerGuard extends OfficeMembersThrottlerGuard {
  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `office-rename-${name}-${tracker}`;
  }
}

/** Behind `@Throttle({ default: OFFICE_OWNER_REQUEST_RATE_LIMIT })`. */
@Injectable()
export class OfficeOwnerRequestThrottlerGuard extends OfficeMembersThrottlerGuard {
  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `office-owner-request-${name}-${tracker}`;
  }
}
