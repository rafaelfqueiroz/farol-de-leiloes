// SPEC-008 BR-008-06, BR-008-07, BR-008-09, BR-008-10: whether an account may receive a notification
// right now. Pure (AR-05): the account's facts and its stored preference come in as arguments.
import type { NotificationEvent } from './notification-events.js';

/**
 * The account's status as stored; a missing one predates the field and counts as active (AR-28).
 * `pending` is a sign-up that has not finished writing its consent records (SPEC-010 BR-010-01).
 */
export type AccountStanding = 'active' | 'pending' | 'deactivated' | 'closed' | undefined;

export type RecipientDecision =
  | { readonly send: true }
  | {
      readonly send: false;
      readonly reason: 'ACCOUNT_NOT_ACTIVE' | 'EMAIL_NOT_CONFIRMED' | 'PREFERENCE_OFF';
    };

export interface RecipientFacts {
  readonly accountStatus: AccountStanding;
  readonly emailVerified: boolean;
  readonly event: NotificationEvent;
  /** The account's choice for the event on the channel used (default on, BR-008-04). */
  readonly preferenceEnabled: boolean;
}

/**
 * - BR-008-10: an account that is not `active` receives nothing, an account notification included:
 *   a deactivated one by rule, a closed one because it is going away (SPEC-010), and a `pending` one
 *   because it is a sign-up still in flight that can authenticate nothing (BR-010-01; the
 *   confirmation e-mail is sent after activation). An account that has yet to accept new terms
 *   (BR-010-05) is still `active`, so its account notifications keep coming.
 * - BR-008-09: an unconfirmed e-mail receives only account notifications.
 * - BR-008-07: an account notification ignores the preference; BR-008-06: any other follows it, as
 *   stored when the notification is sent.
 */
export function decideRecipient(facts: RecipientFacts): RecipientDecision {
  if ((facts.accountStatus ?? 'active') !== 'active') {
    return { send: false, reason: 'ACCOUNT_NOT_ACTIVE' };
  }
  if (!facts.event.optional) return { send: true };
  if (!facts.emailVerified) return { send: false, reason: 'EMAIL_NOT_CONFIRMED' };
  if (!facts.preferenceEnabled) return { send: false, reason: 'PREFERENCE_OFF' };
  return { send: true };
}
