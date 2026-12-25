// SPEC-008 BR-008-32 (#8): what becomes of a digest attempt that did not send. Retries the same
// Brasília day only; waiting for the send rate and the sender's daily quota are not attempts.
import { describe, expect, it } from 'vitest';
import {
  afterDigestFailure,
  DIGEST_CLAIM_LEASE_MINUTES,
  DIGEST_MAX_ATTEMPTS,
  digestFailureKind,
  leaseUntil,
} from './digest-attempt.js';

const iso = (text: string) => new Date(text);
// 06h41 Brasília of 09/03.
const NOW = iso('2099-03-09T09:41:00.000Z');
const DAY = '2099-03-09';
const after = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

describe('the claim', () => {
  it('holds a claim for 10 minutes', () => {
    expect(DIGEST_CLAIM_LEASE_MINUTES).toBe(10);
    expect(leaseUntil(NOW)).toEqual(after(10));
  });
});

describe('what a failed attempt was', () => {
  it.each([
    ['MAIL_WAIT_EXCEEDED', 'TemporaryMailError', 'WAIT'],
    ['MAIL_DAILY_QUOTA', 'TemporaryMailError', 'QUOTA'],
    ['ETIMEDOUT', 'TemporaryMailError', 'TEMPORARY'],
    ['EAUTH', 'PermanentMailError', 'PERMANENT'],
    ['ANYTHING', 'MongoServerError', 'TEMPORARY'],
    [undefined, undefined, 'TEMPORARY'],
  ])('%s of a %s is %s', (code, name, kind) => {
    expect(digestFailureKind(Object.assign(new Error('x'), { code, name }))).toBe(kind);
  });

  it('reads anything that was thrown', () => {
    expect(digestFailureKind(null)).toBe('TEMPORARY');
    expect(digestFailureKind('text')).toBe('TEMPORARY');
  });
});

describe('BR-008-32: after a failed attempt', () => {
  it.each([
    [1, 5],
    [2, 15],
    [3, 60],
  ])('attempt %i is retried %i minutes later', (attempts, minutes) => {
    expect(afterDigestFailure('TEMPORARY', attempts, NOW, DAY)).toEqual({
      state: 'RETRY',
      nextAttemptAt: after(minutes),
      countsAttempt: true,
    });
  });

  it(`gives up after ${DIGEST_MAX_ATTEMPTS} attempts`, () => {
    expect(DIGEST_MAX_ATTEMPTS).toBe(4);
    expect(afterDigestFailure('TEMPORARY', 4, NOW, DAY)).toEqual({ state: 'FAILED' });
    expect(afterDigestFailure('TEMPORARY', 9, NOW, DAY)).toEqual({ state: 'FAILED' });
  });

  it('does not retry a permanent refusal that day', () => {
    expect(afterDigestFailure('PERMANENT', 1, NOW, DAY)).toEqual({ state: 'FAILED' });
  });

  it('gives up when the retry would fall on the next Brasília day', () => {
    // 23h57 Brasília of 09/03: five minutes later is 10/03.
    const late = iso('2099-03-10T02:57:00.000Z');

    expect(afterDigestFailure('TEMPORARY', 1, late, DAY)).toEqual({ state: 'FAILED' });
  });

  it('waiting for the send rate is no attempt: again in a minute', () => {
    expect(afterDigestFailure('WAIT', 4, NOW, DAY)).toEqual({
      state: 'RETRY',
      nextAttemptAt: after(1),
      countsAttempt: false,
    });
  });

  it('the daily quota is no attempt: again in an hour', () => {
    expect(afterDigestFailure('QUOTA', 4, NOW, DAY)).toEqual({
      state: 'RETRY',
      nextAttemptAt: after(60),
      countsAttempt: false,
    });
  });
});
