// #220, SC-07, BR-006-11: the AI search limit is keyed by the authenticated account and fails closed
// when there is none, instead of sharing one counter per address.
import { describe, expect, it } from 'vitest';
import { DomainError } from '../common/errors/domain-error.js';
import { AiSearchThrottlerGuard } from './ai-throttler.module.js';

/** getTracker is protected and reads only the request; the guard's collaborators are not used. */
const tracker = (req: Record<string, unknown>): Promise<string> =>
  new (
    AiSearchThrottlerGuard as unknown as new () => {
      getTracker(r: Record<string, unknown>): Promise<string>;
    }
  )().getTracker(req);

describe('AiSearchThrottlerGuard tracker', () => {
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
