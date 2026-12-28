// SPEC-011 BR-011-39, SPEC-012 BR-012-31: what a change of an office's owner asks of the office's plan.
// `offices` cannot call `subscriptions`, which imports it (AR-54), so the plan side implements this and
// registers itself with `OfficeOwnerChangeRegistry` (from OfficesCoreModule) in its constructor.
import type { ClientSession } from 'mongoose';

/** How the plan of an office stands, for who is about to change its owner. No price and no plan name. */
export interface OfficePlanOutlook {
  /**
   * `charge_failed`: in effect, and the last renewal is not paid. `cancelled`: in effect until the end of
   * the paid period, and not renewing. `none`: nothing that was ever paid.
   */
  readonly plan: 'in_effect' | 'charge_failed' | 'cancelled' | 'ended' | 'none';
  /** The end of the period that is paid; null when it is not known, or nothing paid is in effect. */
  readonly paidUntil: Date | null;
  readonly openCheckout: boolean;
  /** What an earlier change of owner left to do is not finished. */
  readonly releaseOwed: boolean;
}

export interface OfficeOwnerChangeListener {
  /** From what is stored: it writes nothing and asks the payment provider nothing. */
  outlook(officeId: string): Promise<OfficePlanOutlook>;
  /**
   * Inside the transaction that changes the owner: writes down what the change leaves to do, so that
   * the change and what it owes are stored together or not at all. It uses `session`, may run more than
   * once and has no effect outside the database (ADR-006).
   */
  ownerChanging(officeId: string, session: ClientSession): Promise<void>;
  /**
   * After the commit: does what is owed, now. It never throws, and answers whether nothing is left.
   * What is left is tried again without anybody asking, so a caller that cannot wait may go on.
   */
  ownerChanged(officeId: string): Promise<boolean>;
}
