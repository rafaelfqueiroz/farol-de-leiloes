import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { markIsolation } from '../../access/isolation-mark.js';

/**
 * The criteria as stored, in a Mixed path (Mongoose casts nothing in it). In code they are the
 * `FilterData` of interfaces/saved-filter.interface.ts; the service converts between the two.
 */
export interface StoredFilterData {
  state?: string;
  // A list as written today; a string is how the oldest documents may hold one (read as a list).
  city?: string[] | string;
  neighborhood?: string[] | string;
  propertyType?: string[] | string;
  modality?: string[] | string;
  paymentMethods?: string[] | string;
  occupancy?: string;
  // AR-17: price bounds in reais, as Decimal128.
  minPrice?: Types.Decimal128 | null;
  maxPrice?: Types.Decimal128 | null;
  // AR-17: the minimum discount, a percentage, as Decimal128 too.
  minDiscount?: Types.Decimal128 | null;
  sort?: string;
}

@Schema({ collection: 'savedfilters', timestamps: true })
export class SavedFilterEntity extends Document {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'UserEntity',
    required: true,
    index: true,
  })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  name!: string;

  /**
   * BR-007-09: the name trimmed and lower-cased in pt-BR; unique per user. Required since the
   * AR-28 contract (migration 0019 verified that every filter has one).
   */
  @Prop({ required: true, type: String })
  nameKey!: string;

  /**
   * AR-15: which of the user's 1..max places this filter holds. The unique `{ userId, slot }`
   * index IS the limit (see SavedFiltersService.create); deleting the filter frees the place.
   * Required for the same reason as `nameKey`.
   */
  @Prop({ required: true, type: Number })
  slot!: number;

  @Prop({ type: Object, required: true })
  filters!: StoredFilterData;

  /**
   * SPEC-008 BR-008-14, DL-008-04: alerts are OFF when a filter is saved and turned on explicitly.
   * Documents written before SPEC-008 have neither path and read as off (AR-28 expand: the mapper
   * is tolerant, no data migration). The baseline of what the filter already knows lives in the
   * `savedfilteralerts` collection, one document per filter that has alerts on.
   */
  @Prop({ type: Boolean, default: false })
  alertsEnabled?: boolean;

  /** SPEC-008: the instant (injected Clock, AR-24) the alerts were last turned on; absent when off. */
  @Prop({ type: Date })
  alertsEnabledAt?: Date;

  // Set by Mongoose (timestamps: true), not a @Prop.
  createdAt!: Date;
  updatedAt!: Date;
}

export type SavedFilterDocument = HydratedDocument<SavedFilterEntity>;

export const SavedFilterSchema = SchemaFactory.createForClass(SavedFilterEntity);

// AR-16 / TS-14: the isolation class of this collection.
markIsolation(SavedFilterSchema, {
  kind: 'account',
  reason:
    "SPEC-002 BR-002-02: the account's own saved searches, scoped by userId (SavedFiltersRepository); no office sees them (DL-002-08)",
});

// BR-007-09 / BR-007-11: unique per user on the trimmed, lower-cased name. AR-15: unique per user
// on the slot. Both are PARTIAL (on the field existing), as 0016 built them; every filter has both
// since the AR-28 contract, which also dropped the old exact `{ userId, name }` index (0019): the
// nameKey index refuses every duplicate it refused.
// 0016-saved-filter-names builds the same indexes (AR-29); saved-filters-indexes.spec.ts holds them equal.
SavedFilterSchema.index(
  { userId: 1, nameKey: 1 },
  { unique: true, partialFilterExpression: { nameKey: { $exists: true } } },
);
SavedFilterSchema.index(
  { userId: 1, slot: 1 },
  { unique: true, partialFilterExpression: { slot: { $exists: true } } },
);
