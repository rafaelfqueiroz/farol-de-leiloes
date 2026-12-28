// SPEC-011 BR-011-07, BR-011-39, BR-011-43: the change of an office's owner, the same whoever starts it.
// It asks for no request and no caller, so what may start one checks that first.
//
// Two calls, always both: `make`, inside the transaction, and `settle`, after the commit. What the plan
// owes the former owner (SPEC-012 BR-012-31) is written by the first with the change itself, so a
// process that dies between the two loses nothing: the plan side finds it and does it.
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import {
  OfficeMembershipsStore,
  type PresentMembership,
  RelationshipRefusedError,
} from '../access/relationships/office-memberships.store.js';
import { UsersService } from '../users/users.service.js';
import type { OfficePlanOutlook } from './contracts/office-owner-change.listener.js';
import { OfficeOwnerChangeRegistry } from './office-owner-change.registry.js';
import { OfficesRepository } from './offices.repository.js';

export interface OwnerChange {
  readonly officeId: string;
  /** The membership id of the owner until now; null for an office with none (BR-011-43). */
  readonly from: string | null;
  readonly to: PresentMembership;
  /** The membership that asked for it, or OPERATOR (offices.repository.ts). */
  readonly by: string;
  /** From the injected Clock (AR-24). */
  readonly at: Date;
}

@Injectable()
export class OfficeOwnerChange {
  constructor(
    private readonly offices: OfficesRepository,
    private readonly memberships: OfficeMembershipsStore,
    private readonly users: UsersService,
    private readonly plan: OfficeOwnerChangeRegistry,
  ) {}

  /**
   * Inside the caller's transaction, which took the office's turn first and read `from` and `to` after
   * it. Writes the receiving account's marker (BR-002-21): it throws RelationshipRefusedError when that
   * account is not active or is an admin, and a deactivation, a closure or a grant of the admin
   * capability at the same moment conflicts with it. Then the roles, the record, and what the plan owes
   * the former owner, also with none now: the payment method of an earlier one may still be there.
   * Whatever it throws, the transaction must abort.
   */
  async make(change: OwnerChange, session: ClientSession): Promise<void> {
    const { officeId, from, to, by, at } = change;
    if (!(await this.users.recordRelationshipChange(to.accountId, session))) {
      throw new RelationshipRefusedError();
    }
    await this.memberships.passOwnership({ officeId, from, to: to.id }, session);
    await this.offices.recordOwnerChangeAcrossOwners(
      officeId,
      { from, to: to.id, by, at },
      session,
    );
    await this.plan.listener().ownerChanging(officeId, session);
  }

  /** How the plan stands, and whether an earlier change still owes something. It only reads our records. */
  outlook(officeId: string): Promise<OfficePlanOutlook> {
    return this.plan.listener().outlook(officeId);
  }

  /**
   * After the commit: the former owner stops paying, now (BR-012-31). It never throws, and answers
   * whether that is finished. It can take as long as the payment provider does; what is not finished is
   * tried again by itself.
   */
  settle(officeId: string): Promise<boolean> {
    return this.plan.listener().ownerChanged(officeId);
  }
}
