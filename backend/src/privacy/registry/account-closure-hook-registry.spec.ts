// SPEC-010 BR-010-14, BR-010-16: the list of account-closure hooks, filled by the modules that have
// one. Its names go into logs (SC-15), so a bad or repeated one is refused at boot.
import { Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import type { AccountClosureHook } from '../contracts/account-closure-hook.js';
import { AccountClosureHookRegistry } from './account-closure-hook-registry.js';
import { AccountClosureRegistryModule } from './account-closure-registry.module.js';

function hook(name: string): AccountClosureHook {
  return { name, onAccountClosed: () => Promise.resolve() };
}

describe('AccountClosureHookRegistry', () => {
  it('starts empty and keeps the order of registration', () => {
    const registry = new AccountClosureHookRegistry();
    expect(registry.hooks()).toEqual([]);

    const second = hook('Billing-2');
    const first = hook('links');
    registry.register(second);
    registry.register(first);

    expect(registry.hooks()).toEqual([second, first]);
  });

  it('refuses a name already taken', () => {
    const registry = new AccountClosureHookRegistry();
    registry.register(hook('links'));

    expect(() => registry.register(hook('links'))).toThrow(
      'Account closure hook "links" is already registered',
    );
    expect(registry.hooks()).toHaveLength(1);
  });

  it.each(['', 'two words', 'links\n', 'client_links'])(
    'SC-15: refuses the name %j, which is not letters, digits and dashes',
    (name) => {
      const registry = new AccountClosureHookRegistry();

      expect(() => registry.register(hook(name))).toThrow('letters, digits and dashes');
      expect(registry.hooks()).toEqual([]);
    },
  );

  it('the list it answers cannot change the registry', () => {
    const registry = new AccountClosureHookRegistry();
    registry.register(hook('links'));

    (registry.hooks() as AccountClosureHook[]).push(hook('other'));

    expect(registry.hooks().map((registered) => registered.name)).toEqual(['links']);
  });

  it('a hook of another module registers itself through Nest DI', async () => {
    @Injectable()
    class SelfRegisteringHook implements AccountClosureHook {
      readonly name = 'self';

      constructor(registry: AccountClosureHookRegistry) {
        registry.register(this);
      }

      onAccountClosed(): Promise<void> {
        return Promise.resolve();
      }
    }

    @Module({ imports: [AccountClosureRegistryModule], providers: [SelfRegisteringHook] })
    class FeatureModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [FeatureModule, AccountClosureRegistryModule],
    }).compile();

    expect(moduleRef.get(AccountClosureHookRegistry, { strict: false }).hooks()).toEqual([
      moduleRef.get(SelfRegisteringHook, { strict: false }),
    ]);
    await moduleRef.close();
  });
});
