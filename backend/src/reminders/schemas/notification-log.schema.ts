import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { markIsolation } from '../../access/isolation-mark.js';
import { EVENT_TYPES } from '../../notifications/domain/notification-events.js';

/**
 * How a delivery attempt went out: this log's own field, not the reminder's (whose channel is gone,
 * DL-007-05). Every attempt now is EMAIL; older logs keep the SMS or WhatsApp they recorded.
 */
export enum NotificationChannel {
  EMAIL = 'EMAIL',
  SMS = 'SMS',
  WHATSAPP = 'WHATSAPP',
}

/**
 * What the log names beside the notification events: an e-mail that gathers several of them and is
 * no event of its own, so no preference is about it (SPEC-008 BR-008-33).
 */
const LOG_ONLY_EVENT_TYPES = ['DAILY_DIGEST'] as const;

@Schema({ collection: 'notificationlogs', timestamps: { createdAt: true, updatedAt: false } })
export class NotificationLog {
  /**
   * The reminder this attempt delivered. Optional since SPEC-008 (AR-28 expand): an attempt that is
   * not a reminder (an account e-mail, a digest) has none; every row written before has one.
   */
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'ReminderEntity',
    required: false,
    index: true,
  })
  reminderId?: Types.ObjectId;

  /**
   * SPEC-008 BR-008-33: which notification event the attempt was for (an event type of
   * notifications/domain/notification-events.ts), or the daily digest. Absent on rows written
   * before the field.
   */
  @Prop({ required: false, type: String, enum: [...EVENT_TYPES, ...LOG_ONLY_EVENT_TYPES] })
  eventType?: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'UserEntity',
    required: true,
    index: true,
  })
  userId!: Types.ObjectId;

  @Prop({ required: true, type: String, enum: NotificationChannel })
  channel!: NotificationChannel;

  @Prop({ required: true })
  recipient!: string;

  @Prop({ required: true })
  success!: boolean;

  @Prop({ required: false })
  errorMessage?: string;

  /**
   * SPEC-008 BR-008-33: the id the sender gave an accepted message, as received; its reports name
   * the message by it. Absent when the send failed, the sender gave none, or the row is older.
   */
  @Prop({ required: false })
  senderMessageId?: string;
}

export type NotificationLogDocument = HydratedDocument<NotificationLog>;

export const NotificationLogSchema = SchemaFactory.createForClass(NotificationLog);

// AR-16 / TS-14: the isolation class of this collection.
markIsolation(NotificationLogSchema, {
  kind: 'account',
  reason:
    "SPEC-002 BR-002-02: delivery attempts of the account's own reminders (BR-002-29) and account e-mails (SPEC-008 BR-008-33), written for the account the message went to; no API reads them but its own data export",
});

NotificationLogSchema.index({ createdAt: -1 });
