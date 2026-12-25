import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { markIsolation } from '../../access/isolation-mark.js';

/**
 * SPEC-008 BR-008-14, BR-008-15, DL-008-05: one document per saved filter that has alerts on. It
 * exists only while alerts are on: turning them off, deleting the filter and purging the account
 * delete it (BR-007-11, BR-010-15).
 */
@Schema({ collection: 'savedfilteralerts', timestamps: false })
export class SavedFilterAlertEntity extends Document {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'UserEntity', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'SavedFilterEntity', required: true })
  savedFilterId!: Types.ObjectId;

  /** BR-008-15: the instant (injected Clock, AR-24) the properties matching were recorded as known. */
  @Prop({ type: Date, required: true })
  baselineAt!: Date;

  /**
   * The property codes the filter has already told the user about or baselined: at activation, the
   * active properties the filter matched (BR-008-15). Later SPEC-008 work extends it; a code is the
   * public Caixa property number, never an account value (SC-15: still never logged).
   */
  @Prop({ type: [String], default: [] })
  knownCodes!: string[];

  /**
   * SPEC-008 BR-008-17: known codes the filter no longer follows; following is known minus these, so
   * the list is not stored twice. Written by the digest job; absent: it follows all it knows.
   */
  @Prop({ type: [String], default: undefined })
  unfollowedCodes?: string[];
}

export type SavedFilterAlertDocument = HydratedDocument<SavedFilterAlertEntity>;

export const SavedFilterAlertSchema = SchemaFactory.createForClass(SavedFilterAlertEntity);

// AR-16 / TS-14: the isolation class of this collection.
markIsolation(SavedFilterAlertSchema, {
  kind: 'account',
  reason:
    "SPEC-008 BR-008-14: the baseline of one of the account's own saved filters, scoped by userId (SavedFilterAlertsRepository); no office sees it (DL-002-08)",
});

// One baseline per saved filter, whatever races (BR-008-15); the account's purge and export read by
// userId. Migration 0021-saved-filter-alerts-indexes builds the same ones (AR-29);
// saved-filter-alert-indexes.spec.ts holds them equal.
SavedFilterAlertSchema.index({ savedFilterId: 1 }, { unique: true });
SavedFilterAlertSchema.index({ userId: 1 });
