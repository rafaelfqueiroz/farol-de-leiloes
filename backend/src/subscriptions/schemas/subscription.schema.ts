import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { markIsolation } from '../../access/isolation-mark.js';
import {
  IN_EFFECT_STATUSES,
  SUBSCRIPTION_STATUSES,
  type SubscriptionStatus,
} from '../domain/subscription-status.js';

/**
 * SPEC-012 BR-012-06..BR-012-14: the subscription of an OFFICE (not of the member who paid,
 * BR-012-06). Its `_id` is the subscription ref we put on the provider's checkout and subscription,
 * so a provider event can always be traced back to it. Money-free: amounts live at the provider.
 *
 * Created PENDING when checkout starts, with no `officeId` for a first subscription (the office is
 * created once the provider confirms payment, BR-012-07). Every later change is a sync from the
 * provider's current state (BR-012-13) written under the sync lease; nothing else writes status.
 */
@Schema({ collection: 'subscriptions', timestamps: true })
export class SubscriptionEntity {
  /** Absent until the first payment is confirmed and the office exists (BR-012-07). */
  @Prop({ type: MongooseSchema.Types.ObjectId })
  officeId?: Types.ObjectId;

  /** The account that started the checkout: the future sole member of the new office. */
  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  buyerUserId!: Types.ObjectId;

  /**
   * BR-012-31: the account whose payment method pays. The buyer, until the office passes to another
   * owner; then nobody, until the new owner has added a method of their own and continues the plan.
   */
  @Prop({ type: MongooseSchema.Types.ObjectId })
  payerAccountId?: Types.ObjectId;

  /**
   * BR-012-31: the mark of a release that is owed: the instant at which the office passed to another
   * owner, written in the transaction that made the change, or at which a former owner's late request was
   * seen. It is there until the former payer is out of the provider, and a newer mark replaces it.
   */
  @Prop({ type: Date })
  releaseOwedSince?: Date;

  /**
   * BR-012-31: when the office last passed to another owner while it had this subscription. Written with
   * the mark, and kept once the release is done: a request that read the record before a change must not
   * store its account as the payer after it.
   */
  @Prop({ type: Date })
  ownerChangedAt?: Date;

  /**
   * BR-012-31: when the release was last owed again because of a request of a former owner that reached
   * the provider late. Kept like `ownerChangedAt`, and for the same reason.
   */
  @Prop({ type: Date })
  lateRequestAt?: Date;

  /** When that release last did not finish: the repair takes it after the others. Gone with the mark. */
  @Prop({ type: Date })
  releaseFailedAt?: Date;

  /** The lease of the release: one at a time for this document, like the sync's below. */
  @Prop({ type: String })
  releaseLeaseToken?: string;

  @Prop({ type: Date })
  releaseLeaseUntil?: Date;

  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  planId!: Types.ObjectId;

  /** The plan's code at the time it was chosen or last changed (plan edits never reach it). */
  @Prop({ required: true, type: String })
  planCode!: string;

  /**
   * Copied from the plan when the subscription is made or when the provider bills another price
   * (BR-012-04, BR-012-16): editing the catalog never touches an existing subscriber.
   */
  @Prop({ required: true, type: Number, min: 1, validate: Number.isInteger })
  activeJourneyLimit!: number;

  @Prop({ type: String })
  checkoutSessionId?: string;

  @Prop({ type: String })
  stripeCustomerId?: string;

  @Prop({ type: String })
  stripeSubscriptionId?: string;

  @Prop({ required: true, type: String, enum: SUBSCRIPTION_STATUSES, default: 'PENDING' })
  status!: SubscriptionStatus;

  @Prop({ type: Date })
  currentPeriodStart?: Date;

  @Prop({ type: Date })
  currentPeriodEnd?: Date;

  @Prop({ required: true, type: Boolean, default: false })
  cancelAtPeriodEnd!: boolean;

  /** A downgrade scheduled for the start of the next period (BR-012-17). */
  @Prop({ type: MongooseSchema.Types.ObjectId })
  scheduledPlanId?: Types.ObjectId;

  @Prop({ type: Date })
  scheduledChangeAt?: Date;

  /** The provider-confirmed first payment: starts the refund window (BR-012-29). Set once. */
  @Prop({ type: Date })
  firstPaidAt?: Date;

  /** When the subscription lapsed: starts the grace period (BR-012-21). Cleared on leaving it. */
  @Prop({ type: Date })
  lapsedAt?: Date;

  /**
   * `lapsedAt` plus the grace days: a copy for display, refreshed by every sync. The authority is
   * `lapsedAt` and the current SUBSCRIPTION_GRACE_DAYS, computed on every read (BR-012-28).
   */
  @Prop({ type: Date })
  readOnlyAt?: Date;

  /** When the office was created or attached for this subscription (BR-012-07). */
  @Prop({ type: Date })
  provisionedAt?: Date;

  /** The refund lease (BR-012-29): unset on failure, re-claimable after 5 minutes. */
  @Prop({ type: Date })
  refundClaimedAt?: Date;

  /**
   * When the first in-window cancel was accepted (set once, `$min`): the right of withdrawal is
   * judged at THIS instant, so a retry after the window completes a legitimate request.
   */
  @Prop({ type: Date })
  refundRequestedAt?: Date;

  /** The first payment charged nothing (a 100% coupon), stored with `firstPaidAt` (BR-012-29). */
  @Prop({ type: Boolean })
  firstPaymentFree?: boolean;

  /** The last time the reconcile job could not read this record: failures sort last (ADR-005). */
  @Prop({ type: Date })
  lastReconcileFailedAt?: Date;

  @Prop({ type: Date })
  refundedAt?: Date;

  /** The sync lease: one sync of this document at a time (BR-012-13, ADR-005). */
  @Prop({ type: String })
  syncLeaseToken?: string;

  @Prop({ type: Date })
  syncLeaseUntil?: Date;

  /**
   * A delivery that could not take the lease sets this while the lease is live; the holder reads
   * the provider again after its write and clears it (BR-012-13, ADR-005).
   */
  @Prop({ type: Date })
  syncRequestedAt?: Date;

  @Prop({ type: Date })
  lastSyncedAt?: Date;

  /**
   * One open checkout per office, or per buyer while the buyer has no office (BR-012-07,
   * BR-012-08, ADR-005): unique among the records that carry it. Set when the checkout starts and
   * removed by the sync as soon as the provider moves the subscription out of PENDING.
   */
  @Prop({ type: String })
  openCheckoutKey?: string;

  /** Set by `timestamps: true`; the checkout guard and the purge of abandoned checkouts read it. */
  createdAt!: Date;

  /** The same; a release is marked as owed only on a record not written on since it was read. */
  updatedAt!: Date;
}

export type SubscriptionDocument = HydratedDocument<SubscriptionEntity>;

export const SubscriptionSchema = SchemaFactory.createForClass(SubscriptionEntity);

// Built in production by migration 0006-subscription-indexes (AR-29, DV-34), whose unit spec holds
// it equal to these.
// BR-012-13: a provider subscription is stored once. Sparse: a PENDING one has none yet.
SubscriptionSchema.index({ stripeSubscriptionId: 1 }, { unique: true, sparse: true });
SubscriptionSchema.index({ checkoutSessionId: 1 }, { unique: true, sparse: true });
// BR-012-08: at most one subscription in effect per office. A race of two paid checkouts ends
// with one winner here; the other is cancelled at the provider (SubscriptionsService). `officeId`
// must exist: a first subscription has none yet, and absent values would all collide as null.
SubscriptionSchema.index(
  { officeId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      officeId: { $exists: true },
      status: { $in: [...IN_EFFECT_STATUSES] },
    },
    name: 'one_in_effect_subscription_per_office',
  },
);
// AR-27: the office's history (OfficePlanSource reads its in-effect and lapsed ones in one $in).
SubscriptionSchema.index({ officeId: 1, createdAt: -1 });
// Built by migration 0007-billing-indexes (AR-29), whose unit spec holds it equal to these.
// BR-012-07, BR-012-08: never two open checkouts for one office, or for one buyer without an
// office, whatever races. Partial on the key existing: a record that moved on carries none.
SubscriptionSchema.index(
  { openCheckoutKey: 1 },
  {
    unique: true,
    partialFilterExpression: { openCheckoutKey: { $exists: true } },
    name: 'one_open_checkout_per_key',
  },
);
// AR-27: the reconcile job reads the records last synced before a cutoff, oldest first.
SubscriptionSchema.index({ status: 1, lastSyncedAt: 1 });
// AR-27: the purge of abandoned checkouts reads PENDING records older than a cutoff.
SubscriptionSchema.index({ status: 1, createdAt: 1 });

// AR-16: keyed by the office and the provider ids, never listed per owner through a client API
// (BR-012-11's billing view is a service call that resolves the office from the caller's own
// memberships, PR2). Holds no amounts; inventoried in SECURITY §9 (SC-25).
markIsolation(SubscriptionSchema, {
  kind: 'internal',
  reason:
    'Office subscriptions (SPEC-012): operations records keyed by office and provider ids, written only by the provider sync and read by the plan source and the billing service, never listed per owner or account',
});
