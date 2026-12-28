import { Module } from '@nestjs/common';
import { AccountClosureGuardRegistry } from './account-closure-guard-registry.js';
import { AccountClosureHookRegistry } from './account-closure-hook-registry.js';

/**
 * SPEC-010 AR-09: the registries of account-closure guards and hooks, in a module of its own that
 * imports nothing, so any module with one (SPEC-011's offices, SPEC-012) can import it without a cycle
 * and without reaching into the privacy rights part.
 */
@Module({
  providers: [AccountClosureGuardRegistry, AccountClosureHookRegistry],
  exports: [AccountClosureGuardRegistry, AccountClosureHookRegistry],
})
export class AccountClosureRegistryModule {}
