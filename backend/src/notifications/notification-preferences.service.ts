// SPEC-008 BR-008-02..07: the account's notification preferences, listed and changed. The rules are
// the pure ones of domain/notification-events.ts; this adds the account's stored rows.
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import { DomainError } from '../common/errors/domain-error.js';
import type { ErrorCode } from '../common/errors/codes.js';
import {
  offeredEvents,
  planPreferenceChanges,
  resolvePreferences,
  type PreferenceChange,
  type ResolvedPreference,
} from './domain/notification-events.js';
import { NotificationPreferencesRepository } from './notification-preferences.repository.js';

const REFUSALS = {
  UNKNOWN_EVENT_TYPE: 'NOTIFICATION_EVENT_UNKNOWN',
  EVENT_NOT_OFFERED: 'NOTIFICATION_EVENT_NOT_OFFERED',
  EVENT_LOCKED: 'NOTIFICATION_EVENT_LOCKED',
  CHANNEL_NOT_AVAILABLE: 'NOTIFICATION_CHANNEL_UNAVAILABLE',
} as const satisfies Record<string, ErrorCode>;

@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly preferences: NotificationPreferencesRepository) {}

  /** BR-008-05: the events that can reach the account's current personas, defaults applied. */
  async list(ctx: AccessContext): Promise<ResolvedPreference[]> {
    const stored = await this.preferences.findAllOfAccount(ctx);
    return resolvePreferences(offeredEvents(ctx.personas), stored);
  }

  /** All-or-nothing: one refused change refuses the list and writes nothing. Idempotent. */
  async update(
    ctx: AccessContext,
    changes: readonly PreferenceChange[],
  ): Promise<ResolvedPreference[]> {
    const plan = planPreferenceChanges(ctx.personas, changes);
    if (!plan.ok) {
      // AR-40: the event type is context only when it is one of ours; free text never is.
      const known = plan.reason !== 'UNKNOWN_EVENT_TYPE';
      throw new DomainError(REFUSALS[plan.reason], known ? { eventType: plan.eventType } : {});
    }
    await this.preferences.upsertMany(ctx, plan.changes);
    return this.list(ctx);
  }
}
