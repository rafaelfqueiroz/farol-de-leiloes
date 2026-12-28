// SPEC-012: a subscription as the service layer sees it, detached from its document (ids as hex
// strings, absent values as null). Money-free (the amounts live at the provider).
import type { SubscriptionStatus } from './domain/subscription-status.js';

export interface StoredSubscription {
  /** The subscription ref we put on the provider's checkout and subscription. */
  readonly id: string;
  readonly officeId: string | null;
  readonly buyerUserId: string;
  /** BR-012-31: whose payment method pays; null after a release, until the new owner's is known. */
  readonly payerAccountId: string | null;
  /** BR-012-31: since when the release of a former payer is owed; null when none is. */
  readonly releaseOwedSince: Date | null;
  /** BR-012-31: when the office last passed to another owner; null when it never did since this began. */
  readonly ownerChangedAt: Date | null;
  /** BR-012-31: when a former owner's late request last made the release owed again; null when none did. */
  readonly lateRequestAt: Date | null;
  readonly planId: string;
  readonly planCode: string;
  readonly activeJourneyLimit: number;
  readonly checkoutSessionId: string | null;
  readonly stripeCustomerId: string | null;
  readonly stripeSubscriptionId: string | null;
  readonly status: SubscriptionStatus;
  readonly currentPeriodStart: Date | null;
  readonly currentPeriodEnd: Date | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly scheduledPlanId: string | null;
  readonly scheduledChangeAt: Date | null;
  readonly firstPaidAt: Date | null;
  /** The first payment charged nothing (a 100% coupon): not an "earlier paid" subscription. */
  readonly firstPaymentFree: boolean;
  readonly lapsedAt: Date | null;
  readonly readOnlyAt: Date | null;
  readonly provisionedAt: Date | null;
  /** The lease on the refund (BR-012-29): released on failure, retakeable after 5 minutes. */
  readonly refundClaimedAt: Date | null;
  /**
   * The instant the owner's in-window cancel was FIRST accepted: the right of withdrawal is judged
   * at it, so a retry after the window still completes. Set by the first successful claim.
   */
  readonly refundRequestedAt: Date | null;
  readonly refundedAt: Date | null;
  readonly syncLeaseToken: string | null;
  readonly syncLeaseUntil: Date | null;
  readonly lastSyncedAt: Date | null;
  readonly createdAt: Date;
}

/** What starting a checkout stores (billing calls it; the sync specs seed with it). */
export interface NewPendingSubscription {
  /** Also its first payer (BR-012-31). */
  readonly buyerUserId: string;
  readonly planId: string;
  readonly planCode: string;
  readonly activeJourneyLimit: number;
  /** Absent for a first subscription: the office does not exist yet (BR-012-07). */
  readonly officeId?: string;
  readonly checkoutSessionId?: string;
  /**
   * SPEC-012 BR-012-07, BR-012-08: unique among open checkouts (`openCheckoutKey()`), so two
   * checkouts of one office, or of one buyer without an office, cannot both exist. Held only while
   * the record is PENDING: the sync releases it when the provider moves the subscription on.
   */
  readonly openCheckoutKey?: string;
}
