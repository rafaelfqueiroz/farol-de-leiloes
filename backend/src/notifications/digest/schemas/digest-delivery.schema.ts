import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { markIsolation } from '../../../access/isolation-mark.js';

export const DIGEST_DELIVERY_STATES = ['SENDING', 'RETRY', 'DONE', 'FAILED'] as const;
export type DigestDeliveryState = (typeof DIGEST_DELIVERY_STATES)[number];

/** How an account's last composition ended. */
export const DIGEST_DELIVERY_OUTCOMES = ['SENT', 'EMPTY', 'NOT_ELIGIBLE', 'PRIMED'] as const;
export type DigestDeliveryOutcome = (typeof DIGEST_DELIVERY_OUTCOMES)[number];

/**
 * SPEC-008 BR-008-23, BR-008-24, BR-008-28, BR-008-31: ONE row per account, reused every day. It is
 * the claim that keeps two runs from sending twice, and it holds the end of the last window told. It
 * is made by the digest job, exported with the account and deleted by the purge; the history of what
 * was sent is in the delivery log.
 */
@Schema({ collection: 'digestdeliveries', timestamps: true })
export class DigestDeliveryEntity extends Document {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'UserEntity', required: true })
  userId!: Types.ObjectId;

  /** BR-008-24: the end of the last window told or skipped; null before the first. */
  @Prop({ type: Date, default: null })
  cutoffAt!: Date | null;

  /**
   * The Brasília day (`YYYY-MM-DD`, AR-22) of the last claim that may still send or has sent: one
   * digest a day (BR-008-23). Null once a silent first run is done with the account.
   */
  @Prop({ type: String, default: null })
  day!: string | null;

  /**
   * The Import Run of the last claim's digest; null for a first run. No query reads it: it is kept so
   * that operations can trace which import a digest came from.
   */
  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  importRunId!: Types.ObjectId | null;

  @Prop({ type: String, enum: DIGEST_DELIVERY_STATES, required: true })
  state!: DigestDeliveryState;

  @Prop({ type: String, enum: [...DIGEST_DELIVERY_OUTCOMES, null], default: null })
  outcome!: DigestDeliveryOutcome | null;

  /** The `upTo` of the run of the last claim: which run `attempts` counts. */
  @Prop({ type: Date, default: null })
  runUpTo!: Date | null;

  /** Attempts of that run. */
  @Prop({ type: Number, default: 0 })
  attempts!: number;

  @Prop({ type: Date, default: null })
  nextAttemptAt!: Date | null;

  /** Random, set by the claim; every later write of that claim is conditional on it. */
  @Prop({ type: String, default: null })
  claimToken!: string | null;

  @Prop({ type: Date, default: null })
  leaseUntil!: Date | null;

  /**
   * The window moved to the present with nothing composed (7 failed days, or a failed day of a paused
   * account), so the filters' memories do not hold what matched until then: the next composition
   * records it first.
   */
  @Prop({ type: Boolean, default: false })
  memoryBehind!: boolean;

  /** Days in a row, before `day`, on which the digest ended without being done. */
  @Prop({ type: Number, default: 0 })
  failedDays!: number;
}

export type DigestDeliveryDocument = HydratedDocument<DigestDeliveryEntity>;

export const DigestDeliverySchema = SchemaFactory.createForClass(DigestDeliveryEntity);

// AR-16 / TS-14: the isolation class of this collection.
markIsolation(DigestDeliverySchema, {
  kind: 'account',
  reason:
    "SPEC-008 BR-008-23: the state of one account's daily digest, scoped by userId; written by the digest job for that account alone, read by no API but its own data export",
});

// Built in production by migration 0022-digest-indexes (AR-29); digest-indexes.spec.ts holds them
// equal. The unique userId is what settles two claims of a first row (BR-008-28).
DigestDeliverySchema.index({ userId: 1 }, { unique: true });
DigestDeliverySchema.index({ day: 1, state: 1 });
