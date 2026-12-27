import type { ClientSession } from 'mongoose';

/** The closure a guard is asked about. */
export interface AccountClosing {
  readonly userId: string;
  /**
   * `holder`: the person closes their own account (SPEC-010 BR-010-13). `admin`: an admin closes a
   * deactivated account, on its holder's request (SPEC-009 BR-009-22).
   */
  readonly by: 'holder' | 'admin';
}

/**
 * What another module knows that can make an account wait before it is closed (SPEC-011: its owner
 * passes the office on first, BR-011-40). To refuse, it throws the DomainError the person is answered
 * with, which says what to do.
 *
 * It runs INSIDE the closing transaction, after the write that closes the account, so nothing of a
 * refused closure stays. Everything in it uses `session`, may run more than once and has no effect
 * outside the database (ADR-006). It must write whatever another transaction could change under its
 * decision: a read alone does not hold it. The purge never asks a guard.
 *
 * The guard registers itself: it injects `AccountClosureGuardRegistry` (from
 * `AccountClosureRegistryModule`) and calls `register(this)` in its constructor.
 */
export interface AccountClosureGuard {
  /** Stable, letters, digits and dashes, as the name of a hook. */
  readonly name: string;
  check(closing: AccountClosing, session: ClientSession): Promise<void>;
}
