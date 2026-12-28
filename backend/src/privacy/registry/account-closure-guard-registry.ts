// SPEC-010 BR-010-13, SPEC-011 BR-011-40: the one list of what can refuse to close an account.
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import type { AccountClosing, AccountClosureGuard } from '../contracts/account-closure-guard.js';
import { ClosureStepRegistry } from './closure-step-registry.js';

@Injectable()
export class AccountClosureGuardRegistry extends ClosureStepRegistry<AccountClosureGuard> {
  constructor() {
    super('guard');
  }

  /** The guards, in the order of registration. */
  guards(): readonly AccountClosureGuard[] {
    return this.steps();
  }

  /**
   * Asks each guard, inside the closing transaction and after its write on the account. What a guard
   * throws is the answer to the person, and the transaction must abort with it.
   */
  async check(closing: AccountClosing, session: ClientSession): Promise<void> {
    for (const guard of this.steps()) await guard.check(closing, session);
  }
}
