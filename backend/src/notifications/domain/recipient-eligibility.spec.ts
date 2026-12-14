// SPEC-008 BR-008-06, BR-008-07, BR-008-09, BR-008-10: may this account receive this notification?
// Pure (TS-01).
import { describe, expect, it } from 'vitest';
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
