// SPEC-011 BR-011-40, SPEC-010 BR-010-13, SPEC-009 BR-009-22: the owner of an office with other
// members does not close their account first, so an office is never left with nobody to answer for it.
// It runs inside both closing transactions, after the write on the account.
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { OfficeMembershipsStore } from '../access/relationships/office-memberships.store.js';
import { DomainError } from '../common/errors/domain-error.js';
import type {
  AccountClosing,
  AccountClosureGuard,
} from '../privacy/contracts/account-closure-guard.js';
import { AccountClosureGuardRegistry } from '../privacy/registry/account-closure-guard-registry.js';
import { whyClosureWaits } from './domain/office-members.js';
import { OfficesRepository } from './offices.repository.js';

@Injectable()
export class OfficesClosureGuard implements AccountClosureGuard {
  readonly name = 'offices';

  constructor(
    registry: AccountClosureGuardRegistry,
    private readonly memberships: OfficeMembershipsStore,
    private readonly offices: OfficesRepository,
  ) {
    registry.register(this);
  }

  /**
   * A plain member takes the office's turn too, though never refused: their closure decides whether the
   * owner's is, so two closures at once must not each count the other as still there.
   */
  async check({ userId, by }: AccountClosing, session: ClientSession): Promise<void> {
    const own = await this.memberships.activeMembershipOf(userId, session);
    if (!own) return;
    await this.offices.takeMemberTurnForClosure(own.officeId, session);
    const others = await this.memberships.otherMembersNotClosed(own.officeId, userId, session);
    const refusal = whyClosureWaits(
      own.role,
      by,
      others.map(({ account }) => account.status),
    );
    if (refusal !== null) throw new DomainError(refusal);
  }
}
