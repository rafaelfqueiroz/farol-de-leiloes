import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { OFFICE_ROLES, type OfficeRole } from '../../domain/personas.js';

/**
 * How a period ended. `removed`: the owner removed the member; `left`: the member left (BR-011-11);
 * `account_closed`: the account was closed and its data erased.
 */
export const MEMBERSHIP_ENDINGS = ['removed', 'left', 'account_closed'] as const;
export type MembershipEnding = (typeof MEMBERSHIP_ENDINGS)[number];

/** One stay of the person in the office. The last one is the current one while the row is active. */
@Schema({ _id: false })
export class MembershipPeriodEntity {
  @Prop({ required: true, type: Date })
  joinedAt!: Date;

  /** Absent while the period is open. */
  @Prop({ type: Date })
  endedAt?: Date;

  /** The MEMBERSHIP that ended it, never an account id (BR-011-07); absent: the platform did. */
  @Prop({ type: MongooseSchema.Types.ObjectId })
  endedBy?: Types.ObjectId;

  @Prop({ type: String, enum: MEMBERSHIP_ENDINGS })
  endedHow?: MembershipEnding;
}

const MembershipPeriodSchema = SchemaFactory.createForClass(MembershipPeriodEntity);

/**
 * SPEC-011: a person's membership of an office. Owned by the office (AR-11), so the isolation gate
 * requires its spec (test/isolation/office-memberships.isolation.spec.ts).
 *
 * ONE row per person and office: a person who returns gets the same row, with a new period and the
 * same `code`. Every record of the office names its author by this row's id (BR-011-07), so clearing
 * `userId` when the account is erased is enough to cut the link to the person (BR-010-16).
 */
@Schema({ collection: 'officeMemberships', timestamps: true })
export class OfficeMembershipEntity {
  /** Only an office has members; a self-advised investor conducts alone (BR-011-30). */
  @Prop({ required: true, type: String, enum: ['office'] })
  ownerType!: 'office';

  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  ownerId!: Types.ObjectId;

  /** The member's account; null once its data was erased. Never null while the row is active. */
  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  userId!: Types.ObjectId | null;

  @Prop({ required: true, type: String, enum: OFFICE_ROLES })
  role!: OfficeRole;

  /** BR-011-07: what stands for the name of someone who left. Random; tells nothing of the person. */
  @Prop({ required: true, type: String })
  code!: string;

  @Prop({ required: true, type: String, enum: ['active', 'ended'] })
  status!: 'active' | 'ended';

  @Prop({ required: true, type: [MembershipPeriodSchema] })
  periods!: MembershipPeriodEntity[];

  /**
   * BR-011-39: when the last e-mail asking this person to take the office over went out, may have,
   * or was about to; absent when none counts. Kept when they leave, so that coming back starts no new count.
   */
  @Prop({ type: Date })
  ownerRequestEmailAt?: Date;
}

export type OfficeMembershipDocument = HydratedDocument<OfficeMembershipEntity>;

export const OfficeMembershipSchema = SchemaFactory.createForClass(OfficeMembershipEntity);

// Built in production by migration 0023-office-indexes (AR-29), whose spec holds it equal to these.
// Two of them have the same key, so each one needs a name.
//
// Every membership of an account, ended ones included (the export, the purge).
OfficeMembershipSchema.index({ userId: 1 });
// BR-011-04: an account is a member of at most one office at a time, whatever races.
OfficeMembershipSchema.index(
  { userId: 1 },
  {
    name: 'one_active_membership_per_account',
    unique: true,
    partialFilterExpression: { status: 'active' },
  },
);
// BR-011-39: an office never has two owners. An owner who left does not count.
OfficeMembershipSchema.index(
  { ownerType: 1, ownerId: 1 },
  {
    name: 'one_active_owner_per_office',
    unique: true,
    partialFilterExpression: { status: 'active', role: 'owner' },
  },
);
// One row per person and office. Only while there is an account: an office may have many erased ones.
OfficeMembershipSchema.index(
  { ownerType: 1, ownerId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } },
);
// BR-011-07: two people of one office never share a code. Also serves the list of members.
OfficeMembershipSchema.index({ ownerType: 1, ownerId: 1, code: 1 }, { unique: true });
