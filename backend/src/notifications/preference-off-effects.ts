// SPEC-008 (#8): what turning a notice off ends. The module that owns the records registers the
// effect (AR-09): notifications never imports it, so there is no cycle (reminders imports
// notifications for the send-time check, never the other way round). An effect runs inside the
// transaction that writes the preference (ADR-006), so both happen or neither does.
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import type { AccessContext } from '../access/access-context.js';
import type { EventType } from './domain/notification-events.js';

export interface PreferenceOffEffect {
  /** The event whose e-mail being turned off triggers it. */
  readonly eventType: EventType;
  /**
   * Ends what the account can no longer be told about, writing on `session` only (the transaction
   * may be run again). Answers how many records it ended.
   */
  run(ctx: AccessContext, session: ClientSession): Promise<number>;
}

@Injectable()
export class PreferenceOffEffects {
  private readonly effects: PreferenceOffEffect[] = [];

  register(effect: PreferenceOffEffect): void {
    this.effects.push(effect);
  }

  async run(
    turnedOff: readonly string[],
    ctx: AccessContext,
    session: ClientSession,
  ): Promise<number> {
    let ended = 0;
    // one after the other: the operations of a transaction share its session
    for (const effect of this.effects) {
      if (turnedOff.includes(effect.eventType)) ended += await effect.run(ctx, session);
    }
    return ended;
  }
}
