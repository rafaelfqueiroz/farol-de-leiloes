/**
 * A step another spec runs when an account is closed (SPEC-011: end the investor's client links and
 * the advisor's memberships; SPEC-012). It must be IDEMPOTENT: the purge job runs it again for every
 * closed account it purges, which is what repairs a crash between the closure and this step. A hook
 * that throws never undoes the closure; it is logged by name and repeated.
 *
 * The hook registers itself: it injects `AccountClosureHookRegistry` (from
 * `AccountClosureRegistryModule`) and calls `register(this)` in its constructor.
 */
export interface AccountClosureHook {
  /** Stable, letters and digits and dashes: it names the step in the log (SC-15: no data). */
  readonly name: string;
  onAccountClosed(userId: string): Promise<void>;
}
