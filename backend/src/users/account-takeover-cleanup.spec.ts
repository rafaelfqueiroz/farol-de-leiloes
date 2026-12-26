// SPEC-001 DL-001-02: the modules that own the account's data register what the take-over of an
// unconfirmed account removes; the account stays marked until every one of them has run.
import { describe, expect, it, vi } from 'vitest';
import { AccountTakeoverCleanup } from './account-takeover-cleanup.js';
import type { UsersService } from './users.service.js';

const ID = '64b000000000000000000001';

function build() {
  const completeTakeoverCleanup = vi.fn().mockResolvedValue(undefined);
  const cleanup = new AccountTakeoverCleanup({
    completeTakeoverCleanup,
  } as unknown as UsersService);
  const first = { run: vi.fn().mockResolvedValue(undefined) };
  const second = { run: vi.fn().mockResolvedValue(undefined) };
  cleanup.register(first);
  cleanup.register(second);
  return { cleanup, first, second, completeTakeoverCleanup };
}

describe('AccountTakeoverCleanup.finish (DL-001-02)', () => {
  it('runs every effect for a marked account and then removes the mark', async () => {
    const { cleanup, first, second, completeTakeoverCleanup } = build();

    await cleanup.finish({ _id: ID, takeoverCleanupDue: true });

    expect(first.run).toHaveBeenCalledWith(ID);
    expect(second.run).toHaveBeenCalledWith(ID);
    expect(completeTakeoverCleanup).toHaveBeenCalledWith(ID);
  });

  it('takes the id of a stored document as text', async () => {
    const { cleanup, first } = build();

    await cleanup.finish({ _id: { toHexString: () => ID } as never, takeoverCleanupDue: true });

    expect(first.run).toHaveBeenCalledWith(ID);
  });

  it('does nothing for an account that is not marked', async () => {
    const { cleanup, first, completeTakeoverCleanup } = build();

    await cleanup.finish({ _id: ID });

    expect(first.run).not.toHaveBeenCalled();
    expect(completeTakeoverCleanup).not.toHaveBeenCalled();
  });

  it('runs the others when one fails, keeps the mark and reports the failure', async () => {
    const { cleanup, first, second, completeTakeoverCleanup } = build();
    const failure = new Error('write failed');
    first.run.mockRejectedValue(failure);

    await expect(cleanup.finish({ _id: ID, takeoverCleanupDue: true })).rejects.toBe(failure);

    expect(second.run).toHaveBeenCalledWith(ID);
    expect(completeTakeoverCleanup).not.toHaveBeenCalled();
  });
});
