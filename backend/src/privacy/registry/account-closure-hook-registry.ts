// SPEC-010 BR-010-14, BR-010-16: the one list of what runs when an account is closed.
import { Injectable } from '@nestjs/common';
import type { AccountClosureHook } from '../contracts/account-closure-hook.js';
import { ClosureStepRegistry } from './closure-step-registry.js';

@Injectable()
export class AccountClosureHookRegistry extends ClosureStepRegistry<AccountClosureHook> {
  constructor() {
    super('hook');
  }

  /** The hooks, in the order of registration. */
  hooks(): readonly AccountClosureHook[] {
    return this.steps();
  }
}
