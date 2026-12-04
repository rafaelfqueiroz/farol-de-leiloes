import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { markIsolation } from '../../access/isolation-mark.js';
import { MAX_LEAD_MINUTES } from '../domain/reminder-schedule.js';
import { ReminderCancelReason, ReminderState, ReminderStatus } from '../domain/reminder-state.js';

export enum ReminderChannel {
  EMAIL = 'EMAIL',
  SMS = 'SMS',
  WHATSAPP = 'WHATSAPP',
}

// The life cycle lives in domain/ (AR-05); re-exported where the schema's users already look.
export { ReminderState, ReminderCancelReason, ReminderStatus };

@Schema({ collection: 'reminders', timestamps: true })
export class ReminderEntity extends Document {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'UserEntity',
    required: true,
    index: true,
  })
  userId!: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'AuctionEntity',
    required: true,
    index: true,
  })
  auction!: Types.ObjectId;

  /** LEGACY (AR-28): always EMAIL now; delivery follows the user's preferences (DL-007-05). */
  @Prop({ required: true, type: String, enum: ReminderChannel })
  channel!: ReminderChannel;

  /** LEGACY (AR-28): equal to `sendAt`. */
  @Prop({ required: true, type: Date, index: true })
  scheduledAt!: Date;

  @Prop({ required: false, maxlength: 500 })
  description?: string;

  // SPEC-007 BR-007-17 (expand step, AR-28). Written by this release; a row the previous
  // release writes after 0017 (a migrate window or a rollback) has none of them. Reads derive
  // them from the legacy fields until the contract step's reconcile fills them (AR-28).

  /** The property number, so the reminder reads and counts without joining `auctions`. */
  @Prop({ type: String })
  auctionCode?: string;

  /**
   * Which date of the property the reminder is for (a round label, BR-007-13). Null only for a
   * fixed-time legacy reminder whose round could not be resolved (migration 0017).
   */
  @Prop({ type: String, default: null })
  roundLabel?: string | null;

  /** The property date as last synced; null with `roundLabel`. */
  @Prop({ type: Date, default: null })
  dateAt?: Date | null;

  /** BR-007-15: minutes before the date (a day is 1440, Brazil has no DST). Null with `roundLabel`. */
  @Prop({
    type: Number,
    default: null,
    min: 0,
    max: MAX_LEAD_MINUTES,
    validate: { validator: (value: number | null) => value === null || Number.isInteger(value) },
  })
  leadMinutes?: number | null;

  /** BR-007-14: `dateAt - leadMinutes`; kept equal to the legacy `scheduledAt`. */
  @Prop({ type: Date })
  sendAt?: Date;

  // No schema default: a row of the previous release read back would be taken for SCHEDULED.
  @Prop({ type: String, enum: ReminderState })
  state?: ReminderState;

  @Prop({ type: String, enum: ReminderCancelReason, default: null })
  cancelReason?: ReminderCancelReason | null;

  @Prop({ type: Date, default: null })
  sentAt?: Date | null;

  /** Delivery attempts: counted when a delivery claims the reminder (BR-008-32). */
  @Prop({ type: Number, default: 0, min: 0 })
  attempts?: number;

  /** The delivery's lease while `state` is SENDING: after it a dead sender's claim is taken over (#157). */
  @Prop({ type: Date, default: null })
  leaseUntil?: Date | null;

  /** Who holds the claim: the settle of a delivery is conditional on it (#157). Never exposed. */
  @Prop({ type: String, default: null })
  claimToken?: string | null;

  /** The due query skips the reminder until then (an unconfirmed owner is looked at hourly, BR-001-04). */
  @Prop({ type: Date, default: null })
  nextAttemptAt?: Date | null;

  /** LEGACY (AR-28): derived from `state`; the previous release reads and writes only this. */
  @Prop({
    required: true,
    type: String,
    enum: ReminderStatus,
    default: ReminderStatus.PENDING,
  })
  status!: ReminderStatus;

  // Set by Mongoose (timestamps: true), not a @Prop.
  createdAt!: Date;
  updatedAt!: Date;
}

export type ReminderDocument = HydratedDocument<ReminderEntity>;

export const ReminderSchema = SchemaFactory.createForClass(ReminderEntity);

// AR-16 / TS-14: the isolation class of this collection.
markIsolation(ReminderSchema, {
  kind: 'account',
  reason:
    "SPEC-002 BR-002-02: the account's own reminders, scoped by userId (RemindersRepository); the scheduler reads across accounts only through named methods (AR-12)",
});

ReminderSchema.index({ userId: 1, auction: 1 });
ReminderSchema.index({ scheduledAt: 1, status: 1 });

// SPEC-007 AR-29: 0017-reminders-model and 0018-reminders-unique-sending build the same three
// indexes; reminders-indexes.spec.ts holds them equal.
ReminderSchema.index({ state: 1, sendAt: 1 }); // the delivery job's due query (SPEC-008)
ReminderSchema.index({ auctionCode: 1, state: 1 }); // the date sync of a property (BR-007-18, BR-007-19)
// BR-007-16 / AR-15: one SCHEDULED or SENDING reminder per user, property, date and lead time,
// whatever races. SENDING is in it so an identical one cannot be made during a delivery and the
// release back to SCHEDULED never collides (DL-007-10; migration 0018).
// A fixed-time legacy reminder (no roundLabel) is outside it: it names no date to be identical on.
ReminderSchema.index(
  { userId: 1, auctionCode: 1, roundLabel: 1, leadMinutes: 1 },
  {
    unique: true,
    partialFilterExpression: {
      state: { $in: [ReminderState.SCHEDULED, ReminderState.SENDING] },
      status: 'PENDING', // AR-28: a row the previous release marked SENT or CANCELLED frees its place
      roundLabel: { $type: 'string' },
    },
  },
);
