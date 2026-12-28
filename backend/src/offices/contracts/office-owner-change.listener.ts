// SPEC-011 BR-011-39, SPEC-012 BR-012-31: what a change of an office's owner asks of the office's plan.
// `offices` cannot call `subscriptions`, which imports it (AR-54), so the plan side implements this and
// registers itself with `OfficeOwnerChangeRegistry` (from OfficesCoreModule) in its constructor.
import type { ClientSession } from 'mongoose';

export interface OfficeOwnerChangeListener {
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
