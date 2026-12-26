// SPEC-008 BR-008-02..07: the account's notification preferences, listed and changed. The rules are
// the pure ones of domain/notification-events.ts; this adds the account's stored rows.
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import { Clock } from '../common/clock/clock.js';
import { DomainError } from '../common/errors/domain-error.js';
import type { ErrorCode } from '../common/errors/codes.js';
import { UsersService } from '../users/users.service.js';
import {
  DEFAULT_PREFERENCE,
  eventOf,
  isPreferenceEnabled,
  offeredEvents,
  planPreferenceChanges,
  type EventType,
  resolvePreferences,
  type PreferenceChange,
  type ResolvedPreference,
} from './domain/notification-events.js';
import { NotificationPreferencesRepository } from './notification-preferences.repository.js';
import { PreferenceOffEffects } from './preference-off-effects.js';

const REFUSALS = {
  UNKNOWN_EVENT_TYPE: 'NOTIFICATION_EVENT_UNKNOWN',
  EVENT_NOT_OFFERED: 'NOTIFICATION_EVENT_NOT_OFFERED',
  EVENT_LOCKED: 'NOTIFICATION_EVENT_LOCKED',
  CHANNEL_NOT_AVAILABLE: 'NOTIFICATION_CHANNEL_UNAVAILABLE',
} as const satisfies Record<string, ErrorCode>;

@Injectable()
export class NotificationPreferencesService {
  constructor(
    private readonly preferences: NotificationPreferencesRepository,
    private readonly offEffects: PreferenceOffEffects,
    private readonly clock: Clock,
    private readonly users: UsersService,
  ) {}

  /** BR-008-05: the events that can reach the account's current personas, defaults applied. */
  async list(ctx: AccessContext): Promise<ResolvedPreference[]> {
    const stored = await this.preferences.findAllOfAccount(ctx);
    return resolvePreferences(offeredEvents(ctx.personas), stored);
  }

  /**
   * The request's own e-mail choice for `eventType` (BR-008-04: on unless turned off). A sender uses
   * the eligibility check instead: this says nothing of the account's standing.
   */
  async isEmailOn(ctx: AccessContext, eventType: EventType): Promise<boolean> {
    const event = eventOf(eventType);
    if (!event) throw new Error('Unknown notification event type');
    const stored = await this.preferences.findAllOfAccount(ctx);
    return isPreferenceEnabled(event, DEFAULT_PREFERENCE.channel, stored);
  }

  /**
   * All-or-nothing: one refused change refuses the list and writes nothing. Idempotent. What a
   * turned-off event ends (the scheduled reminders, for PROPERTY_DATE_REMINDER) is ended in the same
   * transaction as the choice (ADR-006), and counted. DL-001-02: the transaction commits only while
   * the account has `credentialVersion`, the one the request's session was opened with; otherwise
   * nothing is written and the answer is UNAUTHENTICATED.
   */
  async update(
    ctx: AccessContext,
    changes: readonly PreferenceChange[],
    credentialVersion: number,
  ): Promise<{ preferences: ResolvedPreference[]; cancelledReminders: number }> {
    const plan = planPreferenceChanges(ctx.personas, changes);
    if (!plan.ok) {
      // AR-40: the event type is context only when it is one of ours; free text never is.
      const known = plan.reason !== 'UNKNOWN_EVENT_TYPE';
      throw new DomainError(REFUSALS[plan.reason], known ? { eventType: plan.eventType } : {});
    }
    // What ends with a notice is tied to its e-mail, the one channel that exists (BR-008-03): turning
    // another channel off ends nothing. No test can reach this today, since the plan above refuses
    // every other channel; it holds when SPEC-025 adds WhatsApp.
    const turnedOff = plan.changes
      .filter((change) => !change.enabled && change.channel === DEFAULT_PREFERENCE.channel)
      .map((change) => change.eventType);
    let cancelledReminders = 0;
    await this.preferences.upsertMany(ctx, plan.changes, this.clock.now(), async (session) => {
      cancelledReminders = await this.offEffects.run(turnedOff, ctx, session);
      await this.users.holdCredentialVersion(ctx.accountId, credentialVersion, session);
    });
    return { preferences: await this.list(ctx), cancelledReminders };
  }
}
