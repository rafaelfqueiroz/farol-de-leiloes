// SPEC-012 BR-012-31, SPEC-011 BR-011-39: when an office passes to another owner, the former one stops
// paying: the renewal stops, and their payment methods leave the provider. Pure (AR-05, TS-24): what is
// left to do is decided from what the provider says NOW, so a step is done when a new read says so and
// never because a call did not fail.
import { type ProviderStatus, statusFromProvider } from './provider-state.js';
import { isInEffect, type SubscriptionStatus } from './subscription-status.js';

/** A renewal is charged about one hour after its invoice is made: a release owed for longer is an error. */
export const RELEASE_OVERDUE_MS = 60 * 60 * 1000;

/** What a stored subscription says of who pays it. */
export interface PayerFacts {
  /** The account whose payment method pays; null after a release, until the new owner's is known. */
  readonly payerAccountId: string | null;
  /** The mark: since when a release is owed, by a change of owner or by a late request of a former one. */
  readonly releaseOwedSince: Date | null;
}

export function isReleaseOwed(record: PayerFacts): boolean {
  return record.releaseOwedSince !== null;
}

/** Whether a request of this account may charge the plan, or make it charge again. */
export function mayCharge(record: PayerFacts, accountId: string): boolean {
  return !isReleaseOwed(record) && record.payerAccountId === accountId;
}

/**
 * BR-012-31: whether the owner has to add a payment method for the plan to continue. Not once the plan
 * has ended: no payment method continues it, and the owner contracts again.
 */
export function needsPaymentMethod(
  shown: Pick<PayerFacts, 'payerAccountId'> & { readonly status: SubscriptionStatus },
  owedInTheOffice: boolean,
): boolean {
  return isInEffect(shown.status) && (shown.payerAccountId === null || owedInTheOffice);
}

export function isOverdue(owedSince: Date, now: Date): boolean {
  return now.getTime() - owedSince.getTime() > RELEASE_OVERDUE_MS;
}

/** A saved way to pay, of any kind. */
export interface PaymentMethodFacts {
  readonly id: string;
  /** By the provider's clock, in whole seconds. Only orders them: it never says whose one is. */
  readonly createdAt: Date;
}

export interface CustomerFacts {
  /** Our account id, kept on the provider's customer. */
  readonly accountId: string | null;
  /** A phone or an address, which we never send. */
  readonly hasOtherPersonalData: boolean;
  readonly paymentMethods: readonly PaymentMethodFacts[];
  readonly defaultPaymentMethodId: string | null;
  /** A source of the provider's older interface, which can also be charged. We never make one. */
  readonly hasLegacySource: boolean;
}

export interface SubscriptionFacts {
  readonly status: ProviderStatus;
  readonly cancelAtPeriodEnd: boolean;
  readonly scheduledPriceId: string | null;
  readonly defaultPaymentMethodId: string | null;
}

/** An invoice that is waiting to be paid. */
export interface OpenInvoiceFacts {
  readonly id: string;
  readonly reason: string;
}

/** What a release still has to ask the provider. */
export interface ReleaseWork {
  /** Drop a scheduled change of plan and stop the renewal. */
  readonly stopRenewal: boolean;
  /** The unpaid invoices of an upgrade: with a card of the new owner there, they would be charged to it. */
  readonly voidInvoices: readonly string[];
  /**
   * Every method of the customer, whatever its date. While a release is owed the new owner can open
   * neither the provider's page nor a checkout, so one that was added meanwhile came from a page that
   * the former owner still had open. The exception is accepted (ADR-005): after a late request of the
   * former owner, one that the new owner had added and not used yet goes too.
   */
  readonly detach: readonly string[];
  /** The provider kept a default that points to a method that is gone. */
  readonly clearSubscriptionDefault: boolean;
  readonly clearCustomerDefault: boolean;
  /** Put the present owner on the customer, in place of the former one. */
  readonly writeOwner: boolean;
  /** Only a person can remove it, at the provider. */
  readonly legacySource: boolean;
}

/** Whether the plan is in effect at the provider: only then can it renew, or be charged for a change. */
export function isLive(subscription: SubscriptionFacts): boolean {
  return isInEffect(statusFromProvider(subscription.status, subscription.cancelAtPeriodEnd));
}

/**
 * The invoices of an upgrade that nobody paid. The one of a renewal is not among them: it is for a
 * period of the office's plan, and the new owner pays it to keep the plan.
 */
function unpaidUpgrades(openInvoices: readonly OpenInvoiceFacts[]): string[] {
  return openInvoices.filter(({ reason }) => reason === 'subscription_update').map(({ id }) => id);
}

export function leftToRelease(input: {
  /** Null for a record with no subscription at the provider. */
  readonly subscription: SubscriptionFacts | null;
  /** Of that subscription; read only while it is live. */
  readonly openInvoices: readonly OpenInvoiceFacts[];
  /** Null when there is no customer, or it was deleted at the provider. */
  readonly customer: CustomerFacts | null;
  /** The present owner; null for an office with none. */
  readonly ownerId: string | null;
}): ReleaseWork {
  const { customer, ownerId } = input;
  const live =
    input.subscription !== null && isLive(input.subscription) ? input.subscription : null;
  const methods = customer?.paymentMethods ?? [];
  return {
    // BR-012-31: a plan that was already cancelling stays so.
    stopRenewal: live !== null && (!live.cancelAtPeriodEnd || live.scheduledPriceId !== null),
    voidInvoices: unpaidUpgrades(input.openInvoices),
    detach: methods.map(({ id }) => id),
    clearSubscriptionDefault: pointsToNothing(live?.defaultPaymentMethodId ?? null, methods),
    clearCustomerDefault: pointsToNothing(customer?.defaultPaymentMethodId ?? null, methods),
    // Name, e-mail and account id are written in one call, so the id proves all three.
    writeOwner:
      customer !== null && (customer.accountId !== ownerId || customer.hasOtherPersonalData),
    legacySource: customer?.hasLegacySource ?? false,
  };
}

export function isNothingLeft(work: ReleaseWork): boolean {
  return !(
    work.stopRenewal ||
    work.voidInvoices.length > 0 ||
    work.detach.length > 0 ||
    work.clearSubscriptionDefault ||
    work.clearCustomerDefault ||
    work.writeOwner ||
    work.legacySource
  );
}

/** Whether our record does not say yet what the provider does about the renewal. */
export function isStoredCopyBehind(
  record: { readonly cancelAtPeriodEnd: boolean; readonly scheduledPlanId: string | null },
  subscription: SubscriptionFacts,
): boolean {
  return (
    record.cancelAtPeriodEnd !== subscription.cancelAtPeriodEnd ||
    (record.scheduledPlanId !== null && subscription.scheduledPriceId === null)
  );
}

export type MethodForRenewal =
  /** The customer has none. */
  | { readonly state: 'none' }
  /** The next renewal finds a method that is there. */
  | { readonly state: 'ready' }
  | {
      readonly state: 'fix';
      readonly clearSubscriptionDefault: boolean;
      /** The method to make the customer's default; null when the one it has is right. */
      readonly customerDefault: string | null;
    };

/**
 * A renewal takes the first default it finds, the subscription's and then the customer's, and never a
 * method that is no default. So one that was only added would not be charged, and a default that points
 * to a removed method hides the good one behind it.
 */
export function methodForRenewal(
  customer: CustomerFacts,
  subscriptionDefault: string | null,
): MethodForRenewal {
  const { paymentMethods, defaultPaymentMethodId } = customer;
  const [newest] = [...paymentMethods].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );
  if (newest === undefined) return { state: 'none' };
  const clearSubscriptionDefault = pointsToNothing(subscriptionDefault, paymentMethods);
  if (subscriptionDefault !== null && !clearSubscriptionDefault) return { state: 'ready' };
  const customerIsReady =
    defaultPaymentMethodId !== null && !pointsToNothing(defaultPaymentMethodId, paymentMethods);
  if (customerIsReady && !clearSubscriptionDefault) return { state: 'ready' };
  return {
    state: 'fix',
    clearSubscriptionDefault,
    customerDefault: customerIsReady ? null : newest.id,
  };
}

function pointsToNothing(methodId: string | null, methods: readonly PaymentMethodFacts[]): boolean {
  return methodId !== null && !methods.some(({ id }) => id === methodId);
}
