// SPEC-008 BR-008-06, BR-008-07, BR-008-09, BR-008-10: may this account receive this notification?
// Pure (TS-01).
import { describe, expect, it } from 'vitest';
import { ACCOUNT_STATUSES } from '../../users/user-account.js';
import { eventOf, type NotificationEvent } from './notification-events.js';
import { decideRecipient, type AccountStanding } from './recipient-eligibility.js';

function event(type: string): NotificationEvent {
  const found = eventOf(type);
  if (!found) throw new Error(`unknown event ${type}`);
  return found;
}

const OPTIONAL = event('PROPERTY_DATE_REMINDER');
const ACCOUNT = event('PASSWORD_RECOVERY');

describe('decideRecipient', () => {
  it('sends an optional event to an active, confirmed account that wants it', () => {
    expect(
      decideRecipient({
        accountStatus: 'active',
        emailVerified: true,
        event: OPTIONAL,
        preferenceEnabled: true,
      }),
    ).toEqual({ send: true });
  });

  it('AR-28: an account with no status predates the field and counts as active', () => {
    expect(
      decideRecipient({
        accountStatus: undefined,
        emailVerified: true,
        event: OPTIONAL,
        preferenceEnabled: true,
      }),
    ).toEqual({ send: true });
  });

  it('BR-008-10: a deactivated, closed or pending account receives nothing, an account event included', () => {
    const standings: AccountStanding[] = ['deactivated', 'closed', 'pending'];
    for (const accountStatus of standings) {
      for (const subject of [OPTIONAL, ACCOUNT]) {
        expect(
          decideRecipient({
            accountStatus,
            emailVerified: true,
            event: subject,
            preferenceEnabled: true,
          }),
        ).toEqual({ send: false, reason: 'ACCOUNT_NOT_ACTIVE' });
      }
    }
  });

  it('BR-008-09: an unconfirmed e-mail receives no optional event', () => {
    expect(
      decideRecipient({
        accountStatus: 'active',
        emailVerified: false,
        event: OPTIONAL,
        preferenceEnabled: true,
      }),
    ).toEqual({ send: false, reason: 'EMAIL_NOT_CONFIRMED' });
  });

  it('BR-008-09: an unconfirmed e-mail still receives the account events (confirmation, recovery)', () => {
    expect(
      decideRecipient({
        accountStatus: 'active',
        emailVerified: false,
        event: ACCOUNT,
        preferenceEnabled: true,
      }),
    ).toEqual({ send: true });
  });

  it('BR-008-06: an event the account turned off is not sent', () => {
    expect(
      decideRecipient({
        accountStatus: 'active',
        emailVerified: true,
        event: OPTIONAL,
        preferenceEnabled: false,
      }),
    ).toEqual({ send: false, reason: 'PREFERENCE_OFF' });
  });

  it('BR-008-07: an account event ignores the preference', () => {
    expect(
      decideRecipient({
        accountStatus: 'active',
        emailVerified: false,
        event: ACCOUNT,
        preferenceEnabled: false,
      }),
    ).toEqual({ send: true });
  });

  it('BR-008-09 comes before BR-008-06: an unconfirmed account with the event off is reported as unconfirmed', () => {
    expect(
      decideRecipient({
        accountStatus: 'active',
        emailVerified: false,
        event: OPTIONAL,
        preferenceEnabled: false,
      }),
    ).toEqual({ send: false, reason: 'EMAIL_NOT_CONFIRMED' });
  });
});

// SPEC-008 BR-008-07, BR-008-09, BR-008-10; owner decision of 2026-12-16 (#8): account e-mails may
// reach an account that has not confirmed its address, optional notices wait for the confirmation,
// and every status that is refused stays refused. "Confirmed" (`emailVerified`) and the status are
// separate facts: `pending` is a sign-up in flight (SPEC-010 BR-010-01), not an unconfirmed address.
describe('decideRecipient: every account status, confirmed or not, for every kind of event', () => {
  type Answer = 'send' | 'ACCOUNT_NOT_ACTIVE' | 'EMAIL_NOT_CONFIRMED' | 'PREFERENCE_OFF';

  const LOCKED = [
    'EMAIL_CONFIRMATION',
    'PASSWORD_RECOVERY',
    'ADVISOR_INVITATION',
    'OFFICE_OWNERSHIP_REQUEST',
  ].map(event);

  /** status, address confirmed, the locked events, an optional event on, the same turned off. */
  const MATRIX: readonly (readonly [AccountStanding, boolean, Answer, Answer, Answer])[] = [
    ['active', true, 'send', 'send', 'PREFERENCE_OFF'],
    ['active', false, 'send', 'EMAIL_NOT_CONFIRMED', 'EMAIL_NOT_CONFIRMED'],
    [undefined, true, 'send', 'send', 'PREFERENCE_OFF'],
    [undefined, false, 'send', 'EMAIL_NOT_CONFIRMED', 'EMAIL_NOT_CONFIRMED'],
    ['pending', true, 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE'],
    ['pending', false, 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE'],
    ['deactivated', true, 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE'],
    ['deactivated', false, 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE'],
    ['closed', true, 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE'],
    ['closed', false, 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE'],
  ];

  const answerOf = (
    accountStatus: AccountStanding,
    emailVerified: boolean,
    subject: NotificationEvent,
    preferenceEnabled: boolean,
  ): Answer => {
    const decision = decideRecipient({
      accountStatus,
      emailVerified,
      event: subject,
      preferenceEnabled,
    });
    return decision.send ? 'send' : decision.reason;
  };

  it('covers every stored status, and a missing one', () => {
    const covered = new Set(MATRIX.map(([status]) => status));
    for (const status of [...ACCOUNT_STATUSES, undefined]) expect(covered).toContain(status);
  });

  it.each(MATRIX)(
    'status %s, confirmed %s: locked events %s, optional %s, optional turned off %s',
    (status, verified, locked, optionalOn, optionalOff) => {
      for (const subject of LOCKED) {
        expect(subject.optional).toBe(false);
        // BR-008-07: whatever the stored preference says, a locked event answers the same.
        expect(answerOf(status, verified, subject, true)).toBe(locked);
        expect(answerOf(status, verified, subject, false)).toBe(locked);
      }
      expect(answerOf(status, verified, OPTIONAL, true)).toBe(optionalOn);
      expect(answerOf(status, verified, OPTIONAL, false)).toBe(optionalOff);
    },
  );
});
