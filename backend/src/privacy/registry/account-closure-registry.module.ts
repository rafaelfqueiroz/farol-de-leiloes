import { Module } from '@nestjs/common';
import { AccountClosureHookRegistry } from './account-closure-hook-registry.js';

/**
 * SPEC-010 AR-09: the registry of account-closure hooks, in a module of its own that imports
 * nothing, so any module with a hook (SPEC-011's offices, SPEC-012) can import it without a cycle
 * and without reaching into the privacy rights part.
 */
@Module({
  providers: [AccountClosureHookRegistry],
  exports: [AccountClosureHookRegistry],
})
export class AccountClosureRegistryModule {}
