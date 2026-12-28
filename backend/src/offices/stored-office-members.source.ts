// SPEC-011, SPEC-012 BR-012-20, BR-012-31, BR-009-15: the real OFFICE_MEMBERS_SOURCE. NOT bound yet:
// SubscriptionsModule keeps the default that knows no member until the PR that opens offices.
import { Injectable } from '@nestjs/common';
import { OfficeMembershipsStore } from '../access/relationships/office-memberships.store.js';
import { UsersService } from '../users/users.service.js';
import type {
  MemberContact,
  OfficeMembersSource,
  PresentOwner,
} from './contracts/office-members.source.js';

@Injectable()
export class StoredOfficeMembersSource implements OfficeMembersSource {
  constructor(
    private readonly memberships: OfficeMembershipsStore,
    private readonly users: UsersService,
  ) {}

  async memberContacts(officeId: string): Promise<readonly MemberContact[]> {
    const members = await this.memberships.activeMembersOf(officeId);
    const accounts = await this.users.memberFactsOf(members.map((m) => m.accountId ?? ''));
    return members.flatMap(({ accountId, role }) => {
      const account = accounts.get(accountId ?? '');
      if (account?.status !== 'active') return [];
      const { email, name, emailVerified } = account;
      return [{ email, name, emailVerified, role }];
    });
  }

  async presentOwner(officeId: string): Promise<PresentOwner | null> {
    const present = await this.memberships.presentMembers(officeId);
    const owner = present.find(({ role }) => role === 'owner');
    if (!owner) return null;
    const { email, name } = owner.account;
    return { accountId: owner.accountId, email, name };
  }
}
