import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

/** BR-011-07: who renamed the office and when. Never the name it had. */
@Schema({ _id: false })
export class OfficeRenameEntity {
  /** The MEMBERSHIP that did it, never an account id. */
  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  by!: Types.ObjectId;

  @Prop({ required: true, type: Date })
  at!: Date;
}

const OfficeRenameSchema = SchemaFactory.createForClass(OfficeRenameEntity);

/**
 * BR-011-39: the owner's request that a colleague takes the office over, by MEMBERSHIP ids. It stays
 * after it was declined or ran out, for the owner to see, until it is dismissed or replaced.
 */
@Schema({ _id: false })
export class OwnerRequestEntity {
  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  to!: Types.ObjectId;

  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  by!: Types.ObjectId;

  @Prop({ required: true, type: Date })
  askedAt!: Date;

  @Prop({ required: true, type: Date })
  until!: Date;

  /** Absent unless the colleague said no. */
  @Prop({ type: Date })
  declinedAt?: Date;
}

const OwnerRequestSchema = SchemaFactory.createForClass(OwnerRequestEntity);

/**
 * BR-011-07, BR-011-39, BR-011-43: who passed the ownership to whom, by MEMBERSHIP ids, and when. Each
 * has either `by` or `byOperator`.
 */
@Schema({ _id: false })
export class OwnerChangeEntity {
  /** Absent when the office had no owner (BR-011-43). */
  @Prop({ type: MongooseSchema.Types.ObjectId })
  from?: Types.ObjectId;

  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  to!: Types.ObjectId;

  /** The member who asked for it, inside the product. */
  @Prop({ type: MongooseSchema.Types.ObjectId })
  by?: Types.ObjectId;

  /** BR-011-43: the platform's operator did it, with `npm run offices:pass-ownership`. Never false. */
  @Prop({ type: Boolean })
  byOperator?: true;

  @Prop({ required: true, type: Date })
  at!: Date;
}

const OwnerChangeSchema = SchemaFactory.createForClass(OwnerChangeEntity);

/**
 * SPEC-011 BR-011-01, BR-011-03: an advisor office. It owns itself (`ownerId` is its own id), so it is
 * read through the same owner filter as everything it owns (AR-11, AR-12). It holds no account id:
 * who its people are is in `officeMemberships`. Never deleted when a member's account is (BR-010-16).
 */
@Schema({ collection: 'offices', timestamps: true })
export class OfficeEntity {
  @Prop({ required: true, type: String, enum: ['office'] })
  ownerType!: 'office';

  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  ownerId!: Types.ObjectId;

  @Prop({ required: true, type: String })
  name!: string;

  /** Oldest first. */
  @Prop({ type: [OfficeRenameSchema], default: [] })
  renames!: OfficeRenameEntity[];

  /** At most one (BR-011-39). How it stands: `ownerRequestState` (domain/owner-request.ts). */
  @Prop({ type: OwnerRequestSchema })
  ownerRequest?: OwnerRequestEntity;

  /** Oldest first. */
  @Prop({ type: [OwnerChangeSchema], default: [] })
  ownerChanges!: OwnerChangeEntity[];

  /** The subscription whose first payment created it (BR-011-02, BR-012-07). */
  @Prop({ required: true, type: String })
  subscriptionRef!: string;

  /**
   * A CONFLICT MARKER, so that two changes of one office's members take turns: each counts one here,
   * first thing in its own transaction (`OfficesRepository.takeMemberTurn`). Removing a member,
   * leaving and everything about the ownership do, and so does the closure of a member's account
   * (`takeMemberTurnForClosure`). A number, no personal content.
   */
  @Prop({ required: true, type: Number, min: 0, default: 0 })
  memberChangeCount!: number;
}

export type OfficeDocument = HydratedDocument<OfficeEntity>;

export const OfficeSchema = SchemaFactory.createForClass(OfficeEntity);

// Built in production by migration 0023-office-indexes (AR-29), whose spec holds it equal to this.
// BR-011-02: one payment makes one office, however many times it is confirmed.
OfficeSchema.index({ subscriptionRef: 1 }, { unique: true });
