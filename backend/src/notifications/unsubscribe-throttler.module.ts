// SC-04 (SPEC-008 BR-008-12): the public unsubscribe routes are limited per LINK, and per ADDRESS
// for the requests whose link does not open; each is one counter across the three routes. A link that
// opens never counts against its address, since a mail provider posts one-click for many people from
// few addresses.
import { createHash } from 'node:crypto';
import { Injectable, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import { normalizeOrigin } from '../auth/login-attempts/origin-key.js';
import type { AppConfigService } from '../config/env.js';
import { UnsubscribeLinks } from './unsubscribe-links.js';

export const UNSUBSCRIBE_ORIGIN_RATE_LIMIT = { limit: 300, ttl: 15 * 60 * 1000 } as const;
export const UNSUBSCRIBE_LINK_RATE_LIMIT = { limit: 30, ttl: 60 * 60 * 1000 } as const;

/** SC-04: the origin as it is counted: IPv4-mapped to IPv4, IPv6 to its /64. */
const addressOf = (req: Record<string, unknown>): string =>
  normalizeOrigin(typeof req['ip'] === 'string' ? req['ip'] : undefined);

/** The body's token as it arrived: a guard runs before the body is validated. */
function tokenOf(req: Record<string, unknown>): string | undefined {
  const body = req['body'] as { token?: unknown } | undefined;
  return typeof body?.token === 'string' ? body.token : undefined;
}

/** SC-15: the counter is keyed by a hash, so the storage never holds a usable token. */
function linkOf(req: Record<string, unknown>): string {
  const token = tokenOf(req);
  return token === undefined
    ? `address:${addressOf(req)}`
    : createHash('sha256').update(token).digest('base64url');
}

export function unsubscribeThrottlerOptions(config: AppConfigService): ThrottlerModuleOptions {
  const isTest = config.get('NODE_ENV', { infer: true }) === 'test';
  // Whether the request's link opens: by its seal alone, so nothing is read from the database here.
  const links = new UnsubscribeLinks(config);
  const opens = (context: ExecutionContext) => {
    const token = tokenOf(context.switchToHttp().getRequest());
    return token !== undefined && links.read(token) !== null;
  };
  const generateKey = (_context: unknown, tracker: string, name: string) =>
    `unsubscribe-${name}-${tracker}`;
  return {
    // the guard runs them in the order of their ttl, the address first: a request refused by it is
    // not counted against a link
    throttlers: [
      {
        name: 'origin',
        ...UNSUBSCRIBE_ORIGIN_RATE_LIMIT,
        getTracker: addressOf,
        generateKey,
        // it replaces the module's own skipIf, so the tests' one is repeated
        skipIf: (context: ExecutionContext) => isTest || opens(context),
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
