// SPEC-011 BR-011-43, SPEC-012 BR-012-31: how the plan of an office stands, for the person who is about
// to change its owner. Pure (AR-05). It says what our records say; the provider is not asked.
import { type DisplayCandidate, pickDisplayedSubscription } from './displayed-subscription.js';

export interface OutlookFacts extends DisplayCandidate {
  readonly currentPeriodEnd: Date | null;
}

/** Of `OfficePlanOutlook` (offices/contracts/office-owner-change.listener.ts), but for the release. */
export interface PlanOutlook {
  readonly plan: 'in_effect' | 'charge_failed' | 'cancelled' | 'ended' | 'none';
  readonly paidUntil: Date | null;
  readonly openCheckout: boolean;
}

/** `pickDisplayedSubscription` never picks a PENDING one: a checkout is no plan yet. */
const PLAN_OF = {
  ACTIVE: 'in_effect',
  PAST_DUE: 'charge_failed',
  CANCELING: 'cancelled',
  LAPSED: 'ended',
  PENDING: 'none',
} as const;

export function planOutlook(subscriptions: readonly OutlookFacts[]): PlanOutlook {
  const shown = pickDisplayedSubscription(subscriptions);
  const plan = shown === null ? 'none' : PLAN_OF[shown.status];
  // After a charge that failed, the period stored is the new one, which nobody paid.
  const paid = plan === 'in_effect' || plan === 'cancelled';
  return {
    plan,
    paidUntil: shown !== null && paid ? shown.currentPeriodEnd : null,
    openCheckout: subscriptions.some(({ status }) => status === 'PENDING'),
  };
}
