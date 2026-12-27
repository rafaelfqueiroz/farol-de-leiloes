// SPEC-010 BR-010-14, BR-010-16, SPEC-011 BR-011-39: what offices do once an account is closed: its
// membership ends, and a request to pass the ownership that it is part of is dropped. The row, its code
// and the office stay. The purge repeats it for every account it erases.
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { OfficeMembershipsStore } from '../access/relationships/office-memberships.store.js';
import { Clock } from '../common/clock/clock.js';
import type { AccountClosureHook } from '../privacy/contracts/account-closure-hook.js';
import { AccountClosureHookRegistry } from '../privacy/registry/account-closure-hook-registry.js';
import { OfficesRepository } from './offices.repository.js';

@Injectable()
export class OfficesClosureHook implements AccountClosureHook {
  readonly name = 'offices';

  constructor(
    registry: AccountClosureHookRegistry,
    private readonly memberships: OfficeMembershipsStore,
    private readonly offices: OfficesRepository,
    @InjectConnection() private readonly connection: Connection,
    private readonly clock: Clock, // AR-24
  ) {
    registry.register(this);
  }

  /** Idempotent: with no active membership left there is nothing to do. */
  async onAccountClosed(userId: string): Promise<void> {
    // BR-011-04: an account has at most one, and a closed one gets no other (BR-002-21). Read here
    // first, so that the closure of an account with no office opens no transaction.
    if (!(await this.memberships.activeMembershipOf(userId))) return;
    const at = this.clock.now();
    await this.connection.transaction(async (session) => {
      const own = await this.memberships.activeMembershipOf(userId, session);
      if (!own) return;
      await this.offices.takeMemberTurnForClosure(own.officeId, session);
      await this.memberships.endOfClosedAccount(userId, at, session);
      await this.offices.dropOwnerRequestOfMemberAcrossOwners(own.officeId, own.id, session);
    });
  }
}
