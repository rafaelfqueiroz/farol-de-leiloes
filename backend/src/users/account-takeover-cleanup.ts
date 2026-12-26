// SPEC-001 DL-001-02: what the take-over of an unconfirmed account removes in other modules. The
// module that owns the records registers the effect (AR-09): users and auth never import it. The
// link marks the account in its own atomic update (`takeoverCleanupDue`); every effect runs in the
// one transaction that removes the mark, so they happen whole and once. Before it has committed,
// AuthService issues no session for the account, and whatever writes its records without a session
// (the unsubscribe link) finishes it first.
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import type { UserAccount } from './user-account.js';
import { UsersService } from './users.service.js';

export interface AccountTakeoverEffect {
  /**
   * Removes the account's records of one kind, writing on `session` only (the transaction may be
   * run again).
   */
  run(userId: string, session: ClientSession): Promise<void>;
}

@Injectable()
export class AccountTakeoverCleanup {
  private readonly effects: AccountTakeoverEffect[] = [];

  constructor(private readonly users: UsersService) {}

  register(effect: AccountTakeoverEffect): void {
    this.effects.push(effect);
  }

  /**
   * Nothing for an account without the mark, as read by the caller or as stored by now. A failing
   * effect fails the whole: nothing is removed and the mark stays.
   */
  async finish(account: Pick<UserAccount, '_id' | 'takeoverCleanupDue'>): Promise<void> {
    if (!account.takeoverCleanupDue) return;
    const userId = typeof account._id === 'string' ? account._id : account._id.toHexString();
    await this.users.completeTakeoverCleanup(userId, async (session) => {
      // one after the other: the operations of a transaction share its session
      for (const effect of this.effects) await effect.run(userId, session);
    });
  }
}
