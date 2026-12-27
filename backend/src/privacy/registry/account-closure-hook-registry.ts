// SPEC-010 BR-010-14, BR-010-16, AR-54: the one list of what runs when an account is closed. Hooks
// register themselves when their module is built (`register(this)` in the hook's constructor, as the
// personal-data providers do), so the platform names no feature module. Dependency-free.
import { Injectable } from '@nestjs/common';
import type { AccountClosureHook } from '../contracts/account-closure-hook.js';

/** SC-15: the name goes into logs. */
const HOOK_NAME = /^[A-Za-z0-9-]+$/;

@Injectable()
export class AccountClosureHookRegistry {
  private readonly registered: AccountClosureHook[] = [];

  /** Adds a hook. A bad or taken name is a programming error, found at boot. */
  register(hook: AccountClosureHook): void {
    if (!HOOK_NAME.test(hook.name)) {
      throw new Error(`Account closure hook name "${hook.name}" is not letters, digits and dashes`);
    }
    if (this.registered.some((existing) => existing.name === hook.name)) {
      throw new Error(`Account closure hook "${hook.name}" is already registered`);
    }
    this.registered.push(hook);
  }

  /** The hooks, in the order of registration. */
  hooks(): readonly AccountClosureHook[] {
    return [...this.registered];
  }
}
