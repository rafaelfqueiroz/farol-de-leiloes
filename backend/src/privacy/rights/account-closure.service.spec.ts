// SPEC-010 BR-010-13, BR-010-14: the closure's orchestration over hand-written collaborators (TS-03).
// The real races on MongoDB are in test/integration/account-closure.spec.ts.
import type { ClientSession } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../../common/errors/domain-error.js';
import { FakeClock } from '../../../test/fakes/fake-clock.js';
import type { AccountClosureHook } from '../contracts/account-closure-hook.js';
import { AccountClosureGuardRegistry } from '../registry/account-closure-guard-registry.js';
import { AccountClosureHookRegistry } from '../registry/account-closure-hook-registry.js';
import { AccountClosureService } from './account-closure.service.js';

const ID = '64b000000000000000000001';
const SESSION = { id: 'session' } as unknown as ClientSession;

function build(hooks: AccountClosureHook[] = []) {
  const state = {
    status: 'active' as string,
    closeOutcome: 'closed' as string,
  };
  const auth = {
    // The credential version the proof was given for (DL-001-02): closure is fenced on it.
    reauthenticate: vi.fn().mockResolvedValue({ credentialVersion: 3 }),
    endAllSessionsAndLinks: vi.fn().mockResolvedValue(undefined),
  };
  const users = {
    findById: vi.fn(() => Promise.resolve({ status: state.status })),
    // BR-009-19 / #194: answers 'last_admin' when the account is the only active admin.
    // The transaction asks `mayClose` once the account is closed in it; what it throws aborts it.
    closeAccountKeepingAnAdmin: vi.fn(
      async (
        _userId: string,
        _now: Date,
        _version: number,
        mayClose: (session: ClientSession) => Promise<void>,
      ) => {
        if (state.closeOutcome === 'closed') await mayClose(SESSION);
        return state.closeOutcome;
      },
    ),
  };
  const exports = { cancelLiveOf: vi.fn().mockResolvedValue(1) };
  const reminders = { cancelPendingOfAccount: vi.fn().mockResolvedValue(2) };
  const clock = new FakeClock();
  const registry = new AccountClosureHookRegistry();
  for (const hook of hooks) registry.register(hook);
  const guards = new AccountClosureGuardRegistry();
  const service = new AccountClosureService(
    auth as never,
    users as never,
    exports as never,
    reminders as never,
    registry,
    clock,
    guards,
  );
  return { service, state, auth, users, exports, reminders, clock, registry, guards };
}

describe('closeOwnAccount', () => {
  it('#194: the last active admin cannot close their account: LAST_ADMIN, no effect run', async () => {
    const hook = { name: 'links', onAccountClosed: vi.fn() };
    const { service, state, auth, exports, reminders } = build([hook]);
    state.closeOutcome = 'last_admin';

    await expect(service.closeOwnAccount(ID, { password: 'p' }, 'ip')).rejects.toMatchObject({
      code: 'LAST_ADMIN',
    });

    expect(auth.endAllSessionsAndLinks).not.toHaveBeenCalled();
    expect(exports.cancelLiveOf).not.toHaveBeenCalled();
    expect(reminders.cancelPendingOfAccount).not.toHaveBeenCalled();
    expect(hook.onAccountClosed).not.toHaveBeenCalled();
  });

  it('BR-010-13: a guard that refuses is the answer, and no effect runs', async () => {
    const hook = { name: 'links', onAccountClosed: vi.fn() };
    const { service, guards, auth, exports, reminders } = build([hook]);
    const check = vi.fn().mockRejectedValue(new DomainError('ACCOUNT_OWNS_OFFICE_WITH_MEMBERS'));
    guards.register({ name: 'offices', check });

    await expect(service.closeOwnAccount(ID, { password: 'p' }, 'ip')).rejects.toMatchObject({
      code: 'ACCOUNT_OWNS_OFFICE_WITH_MEMBERS',
    });

    expect(check).toHaveBeenCalledExactlyOnceWith({ userId: ID, by: 'holder' }, SESSION);
    expect(auth.endAllSessionsAndLinks).not.toHaveBeenCalled();
    expect(exports.cancelLiveOf).not.toHaveBeenCalled();
    expect(reminders.cancelPendingOfAccount).not.toHaveBeenCalled();
    expect(hook.onAccountClosed).not.toHaveBeenCalled();
  });

  it('re-authenticates, closes at the Clock instant and runs the effects once', async () => {
    const hook = { name: 'links', onAccountClosed: vi.fn().mockResolvedValue(undefined) };
    const { service, auth, users, exports, reminders, clock } = build([hook]);

    await service.closeOwnAccount(ID, { password: 'p' }, '203.0.113.1');

    expect(auth.reauthenticate).toHaveBeenCalledWith(ID, { password: 'p' }, '203.0.113.1');
    // Fenced on the version the proof was given for.
    expect(users.closeAccountKeepingAnAdmin).toHaveBeenCalledWith(
      ID,
      clock.now(),
      3,
      expect.any(Function),
    );
    expect(auth.endAllSessionsAndLinks).toHaveBeenCalledWith(ID);
    expect(exports.cancelLiveOf).toHaveBeenCalledWith(ID);
    expect(reminders.cancelPendingOfAccount).toHaveBeenCalledWith(ID);
    expect(hook.onAccountClosed).toHaveBeenCalledWith(ID);
  });

  it('an account already closed answers success with no proof asked and nothing done', async () => {
    const { service, state, auth, users } = build();
    state.status = 'closed';

    await expect(service.closeOwnAccount(ID, { password: 'p' }, 'ip')).resolves.toBeUndefined();

    expect(auth.reauthenticate).not.toHaveBeenCalled();
    expect(users.closeAccountKeepingAnAdmin).not.toHaveBeenCalled();
  });

  it('a proof that fails because a concurrent closure just closed the account is success', async () => {
    const { service, state, auth, users } = build();
    auth.reauthenticate.mockImplementation(() => {
      state.status = 'closed';
      return Promise.reject(new DomainError('CURRENT_PASSWORD_INCORRECT'));
    });

    await expect(service.closeOwnAccount(ID, { password: 'p' }, 'ip')).resolves.toBeUndefined();
    expect(users.closeAccountKeepingAnAdmin).not.toHaveBeenCalled();
  });

  it('a proof that fails on an active account is the refusal, and nothing is closed', async () => {
    const { service, auth, users } = build();
    auth.reauthenticate.mockRejectedValue(new DomainError('CURRENT_PASSWORD_INCORRECT'));

    await expect(service.closeOwnAccount(ID, { password: 'p' }, 'ip')).rejects.toMatchObject({
      code: 'CURRENT_PASSWORD_INCORRECT',
    });
    expect(users.closeAccountKeepingAnAdmin).not.toHaveBeenCalled();
  });

  it('the loser of two closures does none of the effects', async () => {
    const hook = { name: 'links', onAccountClosed: vi.fn() };
    const { service, state, auth } = build([hook]);
    state.closeOutcome = 'already_closed';

    await service.closeOwnAccount(ID, { password: 'p' }, 'ip');

    expect(auth.endAllSessionsAndLinks).not.toHaveBeenCalled();
    expect(hook.onAccountClosed).not.toHaveBeenCalled();
  });

  it('DL-001-02: a proof of credentials that changed meanwhile closes nothing, runs no effect and is UNAUTHENTICATED', async () => {
    const hook = { name: 'links', onAccountClosed: vi.fn() };
    const { service, state, auth, exports, reminders } = build([hook]);
    state.closeOutcome = 'stale_credentials';

    await expect(service.closeOwnAccount(ID, { password: 'p' }, 'ip')).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });

    expect(auth.endAllSessionsAndLinks).not.toHaveBeenCalled();
    expect(exports.cancelLiveOf).not.toHaveBeenCalled();
    expect(reminders.cancelPendingOfAccount).not.toHaveBeenCalled();
    expect(hook.onAccountClosed).not.toHaveBeenCalled();
  });

  it('an account that vanished is USER_NOT_FOUND', async () => {
    const { service, state } = build();
    state.closeOutcome = 'not_found';

    await expect(service.closeOwnAccount(ID, { password: 'p' }, 'ip')).rejects.toMatchObject({
      code: 'USER_NOT_FOUND',
    });
  });

  it('a failing step never undoes the closure: the others run and the names are logged without data', async () => {
    const failing = {
      name: 'links',
      onAccountClosed: vi.fn().mockRejectedValue(new Error('boom')),
    };
    const next = { name: 'billing', onAccountClosed: vi.fn().mockResolvedValue(undefined) };
    const { service, auth, exports } = build([failing, next]);
    auth.endAllSessionsAndLinks.mockRejectedValue(new Error('db'));

    await expect(service.closeOwnAccount(ID, { password: 'p' }, 'ip')).resolves.toBeUndefined();

    expect(exports.cancelLiveOf).toHaveBeenCalled();
    expect(next.onAccountClosed).toHaveBeenCalled();
  });
});

describe('applyClosureEffects', () => {
  it('the purge repeats the effects and never asks a guard', async () => {
    const { service, guards } = build();
    const check = vi.fn();
    guards.register({ name: 'offices', check });

    await service.applyClosureEffects(ID);

    expect(check).not.toHaveBeenCalled();
  });

  it('answers the built-in steps and the hooks that failed, separately', async () => {
    const failing = { name: 'links', onAccountClosed: vi.fn().mockRejectedValue(new Error('x')) };
    const { service, exports, reminders } = build([failing]);
    exports.cancelLiveOf.mockRejectedValue(new Error('y'));
    reminders.cancelPendingOfAccount.mockRejectedValue(new Error('z'));

    expect(await service.applyClosureEffects(ID)).toEqual({
      failedSteps: ['exports', 'reminders'],
      failedHooks: ['hook-links'],
    });
  });

  it('runs a hook registered after the service was built', async () => {
    const hook = { name: 'late', onAccountClosed: vi.fn().mockResolvedValue(undefined) };
    const { service, registry } = build();
    registry.register(hook);

    await service.applyClosureEffects(ID);

    expect(hook.onAccountClosed).toHaveBeenCalledWith(ID);
  });

  it('answers none when everything worked', async () => {
    expect(await build().service.applyClosureEffects(ID)).toEqual({
      failedSteps: [],
      failedHooks: [],
    });
  });
});
