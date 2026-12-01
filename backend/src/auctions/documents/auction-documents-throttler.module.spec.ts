// SPEC-005 BR-005-28 (D-65), SC-04, SC-07: the matrícula link's limit is keyed by the authenticated
// account, fails closed when there is none, and is configurable (AR-43).
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../common/errors/domain-error.js';
import { testBusinessConfig } from '../../../test/support/test-env.js';
import {
  auctionDocumentsThrottlerOptions,
  MatriculaLinkThrottlerGuard,
} from './auction-documents-throttler.module.js';

/** getTracker is protected and reads only the request; the guard's collaborators are not used. */
const tracker = (req: Record<string, unknown>): Promise<string> =>
  new (
    MatriculaLinkThrottlerGuard as unknown as new () => {
      getTracker(r: Record<string, unknown>): Promise<string>;
    }
  )().getTracker(req);

const skipIf = (options: unknown) => (options as { skipIf: () => boolean }).skipIf();

describe('MatriculaLinkThrottlerGuard tracker', () => {
  it('keys the counter by the authenticated account', async () => {
    await expect(tracker({ user: { userId: 'u1' } })).resolves.toBe('account:u1');
  });

  it.each([
    ['no user', {}],
    ['a user with no id', { user: {} }],
    ['an address only', { ip: '10.0.0.1' }],
  ])('throws UNAUTHENTICATED with %s (SC-07)', (_name, req) => {
    expect(() => tracker(req)).toThrow(new DomainError('UNAUTHENTICATED'));
  });
});

describe('the matrícula link throttler options (AR-43)', () => {
  it('takes the limit and the window from the business settings, 60 an hour by default', () => {
    const defaults = auctionDocumentsThrottlerOptions(testBusinessConfig(), false);
    const custom = auctionDocumentsThrottlerOptions(
      testBusinessConfig({
        MATRICULA_LINK_RATE_LIMIT: '5',
        MATRICULA_LINK_RATE_WINDOW_MINUTES: '2',
        MATRICULA_LINK_ORIGIN_RATE_LIMIT: '7',
        MATRICULA_LINK_ORIGIN_RATE_WINDOW_MINUTES: '3',
      }),
      false,
    );

    expect(defaults).toMatchObject({
      throttlers: [
        { name: 'default', limit: 60, ttl: 60 * 60 * 1000 },
        { name: 'origin', limit: 60, ttl: 60 * 60 * 1000 },
      ],
    });
    expect(custom).toMatchObject({
      throttlers: [
        { name: 'default', limit: 5, ttl: 2 * 60 * 1000 },
        { name: 'origin', limit: 7, ttl: 3 * 60 * 1000 },
      ],
    });
  });

  it('is switched off only in tests', () => {
    expect(skipIf(auctionDocumentsThrottlerOptions(testBusinessConfig(), true))).toBe(true);
    expect(skipIf(auctionDocumentsThrottlerOptions(testBusinessConfig(), false))).toBe(false);
  });
});

describe('the per-address counter key (SC-04)', () => {
  const key = (ip: string | undefined, name: string) =>
    new (
      MatriculaLinkThrottlerGuard as unknown as new () => {
        generateKey(c: unknown, t: string, n: string): string;
      }
    )().generateKey({ switchToHttp: () => ({ getRequest: () => ({ ip }) }) }, 'account:u1', name);

  it('keys the origin throttler by the normalised address, not by the account', () => {
    expect(key('203.0.113.7', 'origin')).toBe('matricula-link-origin-203.0.113.7');
    expect(key('::ffff:203.0.113.7', 'origin')).toBe(key('203.0.113.7', 'origin'));
    expect(key(undefined, 'origin')).toBe('matricula-link-origin-unknown');
  });

  it('counts an IPv6 client by its /64, not by its address', () => {
    expect(key('2001:db8:1:2::a', 'origin')).toBe(key('2001:db8:1:2:ffff::b', 'origin'));
    expect(key('2001:db8:1:2::a', 'origin')).not.toBe(key('2001:db8:1:3::a', 'origin'));
  });

  it('keeps the per-account key for the default throttler', () => {
    expect(key('203.0.113.7', 'default')).toBe('matricula-link-default-account:u1');
  });
});
