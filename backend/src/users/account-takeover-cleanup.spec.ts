// SPEC-001 DL-001-02: the modules that own the account's data register what the take-over of an
// unconfirmed account removes. They run in the one transaction that removes the account's mark
// (UsersService.completeTakeoverCleanup): whole, and only while the mark is still there.
import { describe, expect, it, vi } from 'vitest';
import { AccountTakeoverCleanup } from './account-takeover-cleanup.js';
import type { UsersService } from './users.service.js';

const ID = '64b000000000000000000001';
const SESSION = { id: 'session' };

function build({ marked = true }: { marked?: boolean } = {}) {
  // as the real one: the work runs on the transaction, only when the mark was still there
  const completeTakeoverCleanup = vi.fn(
    async (_userId: string, remove: (session: unknown) => Promise<void>) => {
      if (marked) await remove(SESSION);
    },
  );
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
  it('runs every effect on the session of the transaction that removes the mark', async () => {
    const { cleanup, first, second, completeTakeoverCleanup } = build();

    await cleanup.finish({ _id: ID, takeoverCleanupDue: true });

    expect(completeTakeoverCleanup).toHaveBeenCalledWith(ID, expect.any(Function));
    expect(first.run).toHaveBeenCalledWith(ID, SESSION);
    expect(second.run).toHaveBeenCalledWith(ID, SESSION);
  });

  it('takes the id of a stored document as text', async () => {
    const { cleanup, first } = build();

    await cleanup.finish({ _id: { toHexString: () => ID } as never, takeoverCleanupDue: true });

    expect(first.run).toHaveBeenCalledWith(ID, SESSION);
  });

  it('does nothing for an account that is not marked', async () => {
    const { cleanup, first, completeTakeoverCleanup } = build();

    await cleanup.finish({ _id: ID });

    expect(first.run).not.toHaveBeenCalled();
    expect(completeTakeoverCleanup).not.toHaveBeenCalled();
  });

  it('runs no effect when the stored account is no longer marked, whatever the caller read', async () => {
    const { cleanup, first, second } = build({ marked: false });

    await cleanup.finish({ _id: ID, takeoverCleanupDue: true });

    expect(first.run).not.toHaveBeenCalled();
    expect(second.run).not.toHaveBeenCalled();
  });

  it('runs one effect after the other, and a failing one fails the whole', async () => {
    const { cleanup, first, second } = build();
    const failure = new Error('write failed');
    first.run.mockRejectedValue(failure);

    await expect(cleanup.finish({ _id: ID, takeoverCleanupDue: true })).rejects.toBe(failure);

    expect(second.run).not.toHaveBeenCalled();
  });
});
