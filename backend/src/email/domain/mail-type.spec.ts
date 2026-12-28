import { describe, expect, it } from 'vitest';
import { MAIL_TYPES, sendPriorityOf } from './mail-type.js';

describe('the mail types (SPEC-008, #8)', () => {
  it('is a closed list whose names fit a message tag (A-Z a-z 0-9 _ -)', () => {
    expect(MAIL_TYPES).toEqual([
      'verification',
      'password-recovery',
      'support-confirmation',
      'support-notice',
      'reminder',
      'payment-failed',
      'import-alert',
      'digest',
      'ownership-request',
    ]);
    for (const type of MAIL_TYPES) expect(type).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('puts account e-mails first and batch ones last', () => {
    const account = ['verification', 'password-recovery', 'ownership-request'] as const;
    const batch = ['reminder', 'digest'] as const;
    const others = [
      'support-confirmation',
      'support-notice',
      'payment-failed',
      'import-alert',
    ] as const;

    for (const first of account) {
      for (const other of others) {
        expect(sendPriorityOf(first)).toBeLessThan(sendPriorityOf(other));
      }
    }
    for (const last of batch) {
      for (const other of others) {
        expect(sendPriorityOf(last)).toBeGreaterThan(sendPriorityOf(other));
      }
    }
  });
});
