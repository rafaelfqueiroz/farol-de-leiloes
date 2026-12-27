// SPEC-011 BR-011-05, BR-011-14: what a member reads of their own office. The office is always the
// one of the caller's current membership (AR-13, BR-002-11).
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import type { OfficeRole } from '../access/domain/personas.js';
import {
  OfficeMembershipsStore,
  type StoredMembership,
} from '../access/relationships/office-memberships.store.js';
import { DomainError } from '../common/errors/domain-error.js';
import { pageOfList, type PageRequest, type Paginated } from '../common/pagination/paginated.js';
import { UsersService } from '../users/users.service.js';
import {
  type MemberAccount,
  membersSeenBy,
  type OfficeMemberView,
  ownerNameOf,
} from './domain/office-members.js';
import { OfficesRepository } from './offices.repository.js';

export interface OfficeView {
  readonly id: string;
  readonly name: string;
  readonly role: OfficeRole;
  readonly memberSince: Date;
  readonly ownerName: string | null;
}

@Injectable()
export class OfficesService {
  constructor(
    private readonly offices: OfficesRepository,
    private readonly memberships: OfficeMembershipsStore,
    private readonly users: UsersService,
  ) {}

  /** The office the caller is a member of, also while it is read-only (BR-011-38). */
  async view(ctx: AccessContext): Promise<OfficeView> {
    const { officeId, role } = ctx.requireOfficeMembership();
    const [office, { members, accounts }] = await Promise.all([
      this.offices.findById(ctx, officeId),
      this.currentMembers(ctx),
    ]);
    const own = members.find(({ accountId }) => accountId === ctx.accountId);
    // The membership ended after the context was built: answered as on the next request.
    if (!office || !own) throw new DomainError('FORBIDDEN');
    return {
      id: officeId,
      name: office.name,
      role,
      memberSince: own.since,
      ownerName: ownerNameOf(members, accounts),
    };
  }

  /**
   * BR-011-14: one page of the office's current members. The page is cut in memory: whether a member
   * is shown depends on their account, which is another collection, and an office has few people.
   */
  async members(ctx: AccessContext, page: PageRequest): Promise<Paginated<OfficeMemberView>> {
    const { role } = ctx.requireOfficeMembership();
    const { members, accounts } = await this.currentMembers(ctx);
    return pageOfList(membersSeenBy({ accountId: ctx.accountId, role }, members, accounts), page);
  }

  private async currentMembers(
    ctx: AccessContext,
  ): Promise<{ members: StoredMembership[]; accounts: ReadonlyMap<string, MemberAccount> }> {
    const members = await this.memberships.activeMembers(ctx);
    const accounts = await this.users.memberFactsOf(members.map((m) => m.accountId ?? ''));
    return { members, accounts };
  }
}
