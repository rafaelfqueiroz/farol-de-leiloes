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
      }),
      false,
    );

    expect(defaults).toMatchObject({ throttlers: [{ limit: 60, ttl: 60 * 60 * 1000 }] });
    expect(custom).toMatchObject({ throttlers: [{ limit: 5, ttl: 2 * 60 * 1000 }] });
  });

  it('is switched off only in tests', () => {
    expect(skipIf(auctionDocumentsThrottlerOptions(testBusinessConfig(), true))).toBe(true);
    expect(skipIf(auctionDocumentsThrottlerOptions(testBusinessConfig(), false))).toBe(false);
  });
});
