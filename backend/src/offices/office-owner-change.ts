// SPEC-011 BR-011-07, BR-011-39: the change of an office's owner, the same whoever starts it. It asks
// for no request and no caller, so what may start one checks that first.
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import {
  OfficeMembershipsStore,
  type PresentMembership,
  RelationshipRefusedError,
} from '../access/relationships/office-memberships.store.js';
import { UsersService } from '../users/users.service.js';
import { OfficesRepository } from './offices.repository.js';

export interface OwnerChange {
  readonly officeId: string;
  /** The membership id of the owner until now. */
  readonly from: string;
  readonly to: PresentMembership;
  /** The membership that asked for it. */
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
  ) {}

  /**
   * Inside the caller's transaction, which took the office's turn first and read `from` and `to` after
   * it. Writes the receiving account's marker (BR-002-21): it throws RelationshipRefusedError when that
   * account is not active or is an admin, and a deactivation, a closure or a grant of the admin
   * capability at the same moment conflicts with it. Then the two roles, and the record. Whatever it
   * throws, the transaction must abort.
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
  }
}
