import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { markIsolation } from '../../access/isolation-mark.js';
import { NOTIFICATION_CHANNELS } from '../domain/notification-events.js';
import { PREFERENCE_SOURCES, type PreferenceSource } from '../domain/unsubscribe.js';

/** One change of the preference (SPEC-008 BR-008-12): when, to what and from where. No IP, no device. */
@Schema({ _id: false })
export class PreferenceHistoryEntity {
  @Prop({ required: true, type: Boolean })
  enabled!: boolean;

  @Prop({ required: true, type: Date })
  at!: Date;

  @Prop({ required: true, type: String, enum: PREFERENCE_SOURCES })
  source!: PreferenceSource;

  /** Which unsubscribe link made it (its random IV); never exported, never a secret. */
  @Prop({ required: false, type: String })
  link?: string;
}

const PreferenceHistorySchema = SchemaFactory.createForClass(PreferenceHistoryEntity);

/**
 * SPEC-008 BR-008-02, BR-008-04: one row per preference the account CHANGED, for an event type on a
 * channel. A preference never changed has no row and is the default (on, by e-mail), so a new event
 * type needs no data migration (AR-28).
 */
@Schema({ collection: 'notificationpreferences', timestamps: true })
export class NotificationPreferenceEntity {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'UserEntity', required: true })
  userId!: Types.ObjectId;

  /** One of the event types of `domain/notification-events.ts` (BR-008-13). */
  @Prop({ required: true, type: String })
  eventType!: string;

  /** BR-008-03: e-mail only until SPEC-025; WhatsApp is not storable before it ships. */
  @Prop({ required: true, type: String, enum: NOTIFICATION_CHANNELS })
  channel!: string;

  @Prop({ required: true, type: Boolean })
  enabled!: boolean;

  /**
   * At most MAX_PREFERENCE_HISTORY entries, oldest first: the audit record, and what an
   * unsubscribe link's undo reads. A change of the value adds one; an off of what is already off
   * adds one too; a link keeps at most one "off" and one "on". Optional: a row written before it
   * has none (AR-28).
   */
  @Prop({ required: false, type: [PreferenceHistorySchema], default: undefined })
  history?: PreferenceHistoryEntity[];
}

export type NotificationPreferenceDocument = HydratedDocument<NotificationPreferenceEntity>;

export const NotificationPreferenceSchema = SchemaFactory.createForClass(
  NotificationPreferenceEntity,
);

// AR-16 / TS-14: the isolation class of this collection.
markIsolation(NotificationPreferenceSchema, {
  kind: 'account',
  reason:
    "SPEC-008 BR-008-02: the account's own notification choices, scoped by userId (NotificationPreferencesRepository); no office sees them (DL-002-08)",
});

// AR-15 / AR-27: one row per account, event type and channel; the loser of a race is refused by
// the index. Built by migration 0020 in production (the specs hold the two equal).
export const NOTIFICATION_PREFERENCE_UNIQUE_INDEX = {
  userId: 1,
  eventType: 1,
  channel: 1,
} as const;
NotificationPreferenceSchema.index(NOTIFICATION_PREFERENCE_UNIQUE_INDEX, { unique: true });
