import { describe, expect, it, vi } from 'vitest';
import { metadata } from './page';

vi.mock('@/app/components/unsubscribe/UnsubscribePage', () => ({ default: () => null }));

// SPEC-008 (#8): the page of a link is personal to whoever holds the e-mail.
describe('the unsubscribe page', () => {
  it('asks not to be indexed and to send no referrer', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.referrer).toBe('no-referrer');
  });
});
