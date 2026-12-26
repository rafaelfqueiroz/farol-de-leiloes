// SPEC-001 DL-001-02: what the take-over of an unconfirmed account removes in other modules. The
// module that owns the records registers the effect (AR-09): users and auth never import it. The
// link marks the account in its own atomic update (`takeoverCleanupDue`), and the mark goes only
// once every effect has run; AuthService issues no session for a marked account before that.
import { Injectable } from '@nestjs/common';
import type { UserAccount } from './user-account.js';
import { UsersService } from './users.service.js';

export interface AccountTakeoverEffect {
  /** Removes the account's records of one kind; idempotent, so it may be run again. */
  run(userId: string): Promise<void>;
}

@Injectable()
export class AccountTakeoverCleanup {
  private readonly effects: AccountTakeoverEffect[] = [];

  constructor(private readonly users: UsersService) {}

  register(effect: AccountTakeoverEffect): void {
    this.effects.push(effect);
  }

  /** Nothing for an account without the mark. A failing effect does not skip the others. */
  async finish(account: Pick<UserAccount, '_id' | 'takeoverCleanupDue'>): Promise<void> {
    if (!account.takeoverCleanupDue) return;
    const userId = typeof account._id === 'string' ? account._id : account._id.toHexString();
    const results = await Promise.allSettled(this.effects.map((effect) => effect.run(userId)));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
    await this.users.completeTakeoverCleanup(userId);
  }
}
