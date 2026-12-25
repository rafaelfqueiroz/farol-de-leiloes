import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { markIsolation } from '../../../access/isolation-mark.js';

/**
 * PRIME records what already matches and sends nothing; SEND tells a completed daily update. OFF is
 * no run: the one note that a process was seen with the switch off, `upTo` the latest instant.
 */
export const DIGEST_RUN_KINDS = ['PRIME', 'SEND', 'OFF'] as const;
export type DigestRunKind = (typeof DIGEST_RUN_KINDS)[number];

/**
 * SUPERSEDED: left unfinished when a first run started over. INCOMPLETE: a SEND whose day ended
 * before it finished.
 */
export const DIGEST_RUN_OUTCOMES = [
  'SUCCESS',
  'PARTIAL_FAILURE',
  'SUPERSEDED',
  'INCOMPLETE',
] as const;
export type DigestRunOutcome = (typeof DIGEST_RUN_OUTCOMES)[number];

/** The day of the OFF note: there is one in all, not one a day. */
export const DIGEST_OFF_DAY = 'switch';

/** The record of one run of the digest (AR-03): one a Brasília day and kind. */
@Schema({ collection: 'digestruns', timestamps: true })
export class DigestRunEntity extends Document {
  /** The Brasília day the run was opened on (`YYYY-MM-DD`, AR-22). */
  @Prop({ type: String, required: true })
  day!: string;

  @Prop({ type: String, enum: DIGEST_RUN_KINDS, required: true })
  kind!: DigestRunKind;

  /** SEND only: the Import Run told, and the Brasília date of its data (BR-008-27). */
  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  importRunId!: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  dataDate!: string | null;

  /**
   * The end of the window: the update's completion (SEND) or the run's start (PRIME). On the OFF
   * note, the latest instant the switch was seen off.
   */
  @Prop({ type: Date, required: true })
  upTo!: Date;

  @Prop({ type: Date, required: true })
  startedAt!: Date;

  @Prop({ type: Date, default: null })
  finishedAt!: Date | null;

  /**
   * The paging cursor: the last account id handled, so that a restart goes on from there. Cleared
   * when the paging ends, when the run ends or is left behind, and when the switch is seen off.
   */
  @Prop({ type: String, default: null })
  lastAccountId!: string | null;

  @Prop({ type: Boolean, default: false })
  paged!: boolean;

  /** Set by the sender's daily quota: nothing is attempted before it. */
  @Prop({ type: Date, default: null })
  resumeAt!: Date | null;

  /** How many accounts ended each way. Numbers only (SC-15). */
  @Prop({ type: Map, of: Number, default: {} })
  counts!: Map<string, number>;

  @Prop({ type: String, enum: [...DIGEST_RUN_OUTCOMES, null], default: null })
  outcome!: DigestRunOutcome | null;
}

export type DigestRunDocument = HydratedDocument<DigestRunEntity>;

export const DigestRunSchema = SchemaFactory.createForClass(DigestRunEntity);

markIsolation(DigestRunSchema, {
  kind: 'public',
  reason:
    'SPEC-008: the job’s own run record (days, instants, counts, codes); no account data beyond the paging cursor of a run under way, an id that is cleared when paging or the run ends or the switch is seen off',
});

// Built in production by migration 0022-digest-indexes (AR-29).
DigestRunSchema.index({ day: 1, kind: 1 }, { unique: true });
