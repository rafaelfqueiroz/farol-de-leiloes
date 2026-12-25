// SC-04 (SPEC-008 BR-008-12): the public unsubscribe routes are limited per ADDRESS and per LINK,
// each one counter across the four routes. An address gets far more than a person needs, since a
// mail provider posts one-click for many people from few addresses.
import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import { normalizeOrigin } from '../auth/login-attempts/origin-key.js';
import type { AppConfigService } from '../config/env.js';

export const UNSUBSCRIBE_ORIGIN_RATE_LIMIT = { limit: 300, ttl: 15 * 60 * 1000 } as const;
export const UNSUBSCRIBE_LINK_RATE_LIMIT = { limit: 30, ttl: 60 * 60 * 1000 } as const;

/** SC-04: the origin as it is counted: IPv4-mapped to IPv4, IPv6 to its /64. */
const addressOf = (req: Record<string, unknown>): string =>
  normalizeOrigin(typeof req['ip'] === 'string' ? req['ip'] : undefined);

/** SC-15: the counter is keyed by a hash, so the storage never holds a usable token. */
function linkOf(req: Record<string, unknown>): string {
  const body = req['body'] as { token?: unknown } | undefined;
  return typeof body?.token === 'string'
    ? createHash('sha256').update(body.token).digest('base64url')
    : `address:${addressOf(req)}`;
}

export function unsubscribeThrottlerOptions(config: AppConfigService): ThrottlerModuleOptions {
  const isTest = config.get('NODE_ENV', { infer: true }) === 'test';
  const generateKey = (_context: unknown, tracker: string, name: string) =>
    `unsubscribe-${name}-${tracker}`;
  return {
    // in this order: a refused address is not counted against a link
    throttlers: [
      {
        name: 'origin',
        ...UNSUBSCRIBE_ORIGIN_RATE_LIMIT,
        getTracker: addressOf,
        generateKey,
      },
      { name: 'link', ...UNSUBSCRIBE_LINK_RATE_LIMIT, getTracker: linkOf, generateKey },
    ],
    // Specs call the routes from one address far past these; the limits have their own spec.
    skipIf: () => isTest,
  };
}

export const UnsubscribeThrottlerModule = ThrottlerModule.forRootAsync({
  inject: [ConfigService],
  useFactory: unsubscribeThrottlerOptions,
});

@Injectable()
export class UnsubscribeThrottlerGuard extends ThrottlerGuard {}
