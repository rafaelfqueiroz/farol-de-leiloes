// SPEC-008 BR-008-06, 07, 09, 10, 11: may this account receive this notification now? Reads the
// account through UsersService (AR-09) and its stored preference, then asks the pure decision.
import { Injectable } from '@nestjs/common';
import { isObjectIdString } from '../access/owner-filter.js';
import { UsersService } from '../users/users.service.js';
import {
  DEFAULT_PREFERENCE,
  eventOf,
  isPreferenceEnabled,
  pausesOf,
} from './domain/notification-events.js';
import type { Pause } from './domain/net-changes.js';
import { decideRecipient, type RecipientDecision } from './domain/recipient-eligibility.js';
import { NotificationPreferencesRepository } from './notification-preferences.repository.js';

@Injectable()
export class NotificationEligibilityService {
  constructor(
    private readonly users: UsersService,
    private readonly preferences: NotificationPreferencesRepository,
  ) {}

  /**
   * AR-12 / AR-14: JOB ONLY. The decision for an e-mail of `eventType` to the account `accountId`, as
   * it stands now. A job takes the id from the record it is delivering; a request handler never calls
   * this (the answer would tell whether an account exists).
   */
  async checkByJob(accountId: string, eventType: string): Promise<RecipientDecision> {
    const event = eventOf(eventType);
    if (!event) throw new Error('Unknown notification event type');
    const user = isObjectIdString(accountId) ? await this.users.findById(accountId) : null;
    if (!user) return { send: false, reason: 'ACCOUNT_NOT_ACTIVE' };
    const stored = event.optional ? await this.preferences.findAllOfAccountByJob(accountId) : [];
    return decideRecipient({
      accountStatus: user.status,
      emailVerified: user.emailVerified === true,
      event,
      preferenceEnabled: isPreferenceEnabled(event, DEFAULT_PREFERENCE.channel, stored),
    });
  }

  /**
   * AR-12: JOB ONLY. BR-008-24: the times the account had the e-mail of `eventType` off and then on
   * again. Asked AFTER `checkByJob`, so that a pause that ended before that answer is among them.
   */
  async pausesByJob(accountId: string, eventType: string): Promise<Pause[]> {
    const event = eventOf(eventType);
    if (!event) throw new Error('Unknown notification event type');
    const stored = await this.preferences.findAllOfAccountByJob(accountId);
    return pausesOf(event, DEFAULT_PREFERENCE.channel, stored);
  }
}
