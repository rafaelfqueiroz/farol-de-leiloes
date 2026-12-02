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
   * BR-007-09: the name trimmed and lower-cased in pt-BR; unique per user. Optional only because
   * a filter written before migration 0016 (or by the previous release) has none; every filter the
   * service writes has one.
   */
  @Prop({ type: String })
  nameKey?: string;

  /**
   * AR-15: which of the user's 1..max places this filter holds. The unique `{ userId, slot }`
   * index IS the limit (see SavedFiltersService.create); deleting the filter frees the place.
   * Optional for the same reason as `nameKey`.
   */
  @Prop({ type: Number })
  slot?: number;

  @Prop({ type: Object, required: true })
  filters!: StoredFilterData;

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

// AR-28 expand: the exact-name index stays until a contract step drops it (the previous release
// relies on it, and it is stricter nowhere: a duplicate by nameKey is always refused by the index
// below). BR-007-09 / BR-007-11: unique per user on the trimmed, lower-cased name. AR-15: unique
// per user on the slot. Both are PARTIAL (on the field existing), so a filter written without them
// (the previous release, during a rollback) never collides with another such filter.
// 0016-saved-filter-names builds the same indexes (AR-29); saved-filters-indexes.spec.ts holds them equal.
SavedFilterSchema.index({ userId: 1, name: 1 }, { unique: true });
SavedFilterSchema.index(
  { userId: 1, nameKey: 1 },
  { unique: true, partialFilterExpression: { nameKey: { $exists: true } } },
);
SavedFilterSchema.index(
  { userId: 1, slot: 1 },
  { unique: true, partialFilterExpression: { slot: { $exists: true } } },
);
