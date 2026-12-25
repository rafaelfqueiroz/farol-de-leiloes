// SPEC-008 (#8), SC-15: how a failed or accepted SMTP exchange is read. Fake values only (TS-27).
import { describe, expect, it } from 'vitest';
import {
  classifySmtpFailure,
  MAX_SEND_WAIT_MS,
  messageIdFromReply,
  RATE_REFUSAL_RETRY_DELAYS_MS,
  rateRetryDelayMs,
} from './smtp-outcome.js';
import { CLAIM_LEASE_MINUTES } from '../../reminders/domain/reminder-delivery.js';
import { MAIL_INLINE_BUDGET_MS, MAIL_SEND_TIMEOUT_MS } from '../../support/domain/mail-outbox.js';

const RATE = '454 Throttling failure: Maximum sending rate exceeded.';
const QUOTA = '454 Throttling failure: Daily message quota exceeded.';

const smtpError = (code: string | undefined, responseCode?: number, response?: string) =>
  Object.assign(new Error('refused fulana.ficticia@example.test'), {
    code,
    responseCode,
    response,
  });

describe('classifySmtpFailure', () => {
  it.each([
    ['EMESSAGE', 454, RATE, 'temporary', 'MAIL_RATE_LIMITED', true],
    ['EENVELOPE', 454, RATE, 'temporary', 'MAIL_RATE_LIMITED', true],
    ['EMESSAGE', 454, QUOTA, 'temporary', 'MAIL_DAILY_QUOTA', false],
    ['EAUTH', 454, '454 Temporary authentication failure', 'temporary', 'EAUTH', false],
    ['EENVELOPE', 450, '450 mailbox busy', 'temporary', 'EENVELOPE', false],
    ['EPROTOCOL', 421, '421 try again later', 'temporary', 'EPROTOCOL', false],
    ['EAUTH', 535, '535 Authentication Credentials Invalid', 'permanent', 'EAUTH', false],
    ['EENVELOPE', 550, '550 no such user', 'permanent', 'EENVELOPE', false],
    ['EMESSAGE', 554, RATE.replace('454', '554'), 'permanent', 'EMESSAGE', false],
    ['ETIMEDOUT', undefined, undefined, 'temporary', 'ETIMEDOUT', false],
    ['ECONNECTION', undefined, undefined, 'temporary', 'ECONNECTION', false],
    ['ESOCKET', undefined, undefined, 'temporary', 'ESOCKET', false],
    ['EAUTH', undefined, undefined, 'permanent', 'EAUTH', false],
    ['EENVELOPE', undefined, undefined, 'permanent', 'EENVELOPE', false],
    ['EMESSAGE', undefined, undefined, 'permanent', 'EMESSAGE', false],
  ])('%s %s %s is %s (%s)', (code, responseCode, response, kind, safe, refusedForRate) => {
    expect(classifySmtpFailure(smtpError(code, responseCode, response))).toEqual({
      kind,
      code: safe,
      refusedForRate,
    });
  });

  it('SC-15: a code that is not shaped like a code is replaced, never passed on', () => {
    for (const code of ['fulana.ficticia@example.test', 'free text', 42, undefined]) {
      expect(classifySmtpFailure({ code }).code).toBe('MAIL_SEND_FAILED');
    }
  });

  it('reads anything thrown, taking an unknown failure for temporary', () => {
    for (const thrown of [undefined, null, 'boom', new Error('boom')]) {
      expect(classifySmtpFailure(thrown)).toEqual({
        kind: 'temporary',
        code: 'MAIL_SEND_FAILED',
        refusedForRate: false,
      });
    }
  });

  it('takes a 454 with no reply text for a plain temporary refusal', () => {
    expect(classifySmtpFailure({ code: 'EMESSAGE', responseCode: 454 })).toEqual({
      kind: 'temporary',
      code: 'EMESSAGE',
      refusedForRate: false,
    });
  });
});

describe('rateRetryDelayMs: only a refusal for the rate is tried again, a bounded number of times', () => {
  const refused = classifySmtpFailure(smtpError('EMESSAGE', 454, RATE));
  const quota = classifySmtpFailure(smtpError('EMESSAGE', 454, QUOTA));
  const timeout = classifySmtpFailure(smtpError('ETIMEDOUT'));

  it('backs off a little longer each time and then stops', () => {
    expect(RATE_REFUSAL_RETRY_DELAYS_MS).toEqual([1_000, 2_000]);
    expect(rateRetryDelayMs(refused, 0, 0, MAX_SEND_WAIT_MS)).toBe(1_000);
    expect(rateRetryDelayMs(refused, 1, 0, MAX_SEND_WAIT_MS)).toBe(2_000);
    expect(rateRetryDelayMs(refused, 2, 0, MAX_SEND_WAIT_MS)).toBeUndefined();
  });

  it('never retries a timeout or a daily-quota refusal', () => {
    expect(rateRetryDelayMs(timeout, 0, 0, MAX_SEND_WAIT_MS)).toBeUndefined();
    expect(rateRetryDelayMs(quota, 0, 0, MAX_SEND_WAIT_MS)).toBeUndefined();
  });

  it('does not start a wait that ends past the deadline', () => {
    expect(rateRetryDelayMs(refused, 0, 4_000, 5_000)).toBe(1_000);
    expect(rateRetryDelayMs(refused, 0, 4_001, 5_000)).toBeUndefined();
  });
});

describe('the wait bound stays inside every caller’s time limit', () => {
  it('is below the request’s own wait, the support worker’s send limit and the reminder lease', () => {
    expect(MAX_SEND_WAIT_MS).toBeLessThan(MAIL_INLINE_BUDGET_MS);
    expect(MAX_SEND_WAIT_MS).toBeLessThan(MAIL_SEND_TIMEOUT_MS);
    expect(MAX_SEND_WAIT_MS).toBeLessThan(CLAIM_LEASE_MINUTES * 60_000);
  });
});

describe('messageIdFromReply', () => {
  it('takes the id of a `250 Ok <id>` reply as received', () => {
    expect(messageIdFromReply('250 Ok 01000190abc-7f3e1a2b-0000-000000')).toBe(
      '01000190abc-7f3e1a2b-0000-000000',
    );
    expect(messageIdFromReply('250 Ok Abc_1.2\r\n')).toBe('Abc_1.2');
  });

  it.each([
    '250 2.0.0 Ok: queued as 4F9D2',
    '250 Ok',
    '250 Ok two words',
    '250 Ok fulana.ficticia@example.test',
    `250 Ok ${'a'.repeat(201)}`,
    '354 go ahead',
    '',
    undefined,
    42,
  ])('answers nothing for %s', (reply) => {
    expect(messageIdFromReply(reply)).toBeUndefined();
  });
});
