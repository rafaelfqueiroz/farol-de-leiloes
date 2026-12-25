// SPEC-008 BR-008-06 (owner decision of 2026-12-22 on issue #8): turning reminder e-mails off cancels
// the account's scheduled reminders at once, with the reason, in the transaction of the preference
// (ADR-006). Registered with the notifications module, which knows nothing of reminders (AR-09).
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import type { AccessContext } from '../access/access-context.js';
import {
  PreferenceOffEffects,
  type PreferenceOffEffect,
} from '../notifications/preference-off-effects.js';
import { RemindersRepository } from './reminders.repository.js';

@Injectable()
export class RemindersPreferenceOff implements PreferenceOffEffect {
  readonly eventType = 'PROPERTY_DATE_REMINDER';

  constructor(
    effects: PreferenceOffEffects,
    private readonly reminders: RemindersRepository,
  ) {
    effects.register(this);
  }

  run(ctx: AccessContext, session: ClientSession): Promise<number> {
    return this.reminders.cancelScheduledForEmailsOff(ctx, session);
  }
}
