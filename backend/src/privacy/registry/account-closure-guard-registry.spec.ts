// SPEC-010 BR-010-13, SPEC-011 BR-011-40: the list of account-closure guards and how a closure asks
// them. The rules of a name, and self-registration, are those of the hooks.
import type { ClientSession } from 'mongoose';
import { describe, expect, it } from 'vitest';
import type { AccountClosing, AccountClosureGuard } from '../contracts/account-closure-guard.js';
import { AccountClosureGuardRegistry } from './account-closure-guard-registry.js';

const CLOSING: AccountClosing = { userId: '64b000000000000000000001', by: 'holder' };
const SESSION = { id: 'session' } as unknown as ClientSession;

class RecordingGuard implements AccountClosureGuard {
  constructor(
    readonly name: string,
    private readonly asked: unknown[],
    private readonly refusal?: Error,
  ) {}

  check(...question: Parameters<AccountClosureGuard['check']>): Promise<void> {
    this.asked.push([this.name, ...question]);
    return this.refusal ? Promise.reject(this.refusal) : Promise.resolve();
  }
}

describe('AccountClosureGuardRegistry', () => {
  it('asks every guard, in the order of registration, with the closure and its session', async () => {
    const registry = new AccountClosureGuardRegistry();
    const asked: unknown[] = [];
    registry.register(new RecordingGuard('second', asked));
    registry.register(new RecordingGuard('first', asked));

    await registry.check(CLOSING, SESSION);

    expect(asked).toEqual([
      ['second', CLOSING, SESSION],
      ['first', CLOSING, SESSION],
    ]);
  });

  it('the first refusal is the answer, and nobody else is asked', async () => {
    const registry = new AccountClosureGuardRegistry();
    const asked: unknown[] = [];
    registry.register(new RecordingGuard('refuses', asked, new Error('wait')));
    registry.register(new RecordingGuard('later', asked));

    await expect(registry.check(CLOSING, SESSION)).rejects.toThrow('wait');

    expect(asked).toHaveLength(1);
  });

  it('with no guard, no closure waits', async () => {
    const registry = new AccountClosureGuardRegistry();

    await expect(registry.check(CLOSING, SESSION)).resolves.toBeUndefined();
    expect(registry.guards()).toEqual([]);
  });

  it('refuses a taken name and one that is not letters, digits and dashes', () => {
    const registry = new AccountClosureGuardRegistry();
    registry.register(new RecordingGuard('offices', []));

    expect(() => registry.register(new RecordingGuard('offices', []))).toThrow(
      'Account closure guard "offices" is already registered',
    );
    expect(() => registry.register(new RecordingGuard('two words', []))).toThrow(
      'Account closure guard name "two words" is not letters, digits and dashes',
    );
    expect(registry.guards().map(({ name }) => name)).toEqual(['offices']);
  });
});
