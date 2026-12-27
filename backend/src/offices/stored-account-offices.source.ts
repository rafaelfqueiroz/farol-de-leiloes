// SPEC-011, SPEC-009 BR-009-13: the real ACCOUNT_OFFICES_SOURCE. NOT bound yet: AdminAccountsModule
// keeps the default that knows no office until the PR that opens offices.
import { Injectable } from '@nestjs/common';
import { OfficeMembershipsStore } from '../access/relationships/office-memberships.store.js';
import type { AccountOffice, AccountOfficesSource } from './contracts/account-offices.source.js';
import { OfficesRepository } from './offices.repository.js';

@Injectable()
export class StoredAccountOfficesSource implements AccountOfficesSource {
  constructor(
    private readonly memberships: OfficeMembershipsStore,
    private readonly offices: OfficesRepository,
  ) {}

  async officesOf(accountId: string): Promise<readonly AccountOffice[]> {
    const membership = await this.memberships.activeMembershipOf(accountId);
    if (!membership) return [];
    const names = await this.offices.namesAcrossOwners([membership.officeId]);
    return [...names].map(([id, name]) => ({ id, name }));
  }
}
