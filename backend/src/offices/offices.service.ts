// SPEC-011: what a member reads of their own office (BR-011-05, BR-011-14) and changes in it: its name
// (BR-011-03) and who is in it (BR-011-11). Who owns it is in office-ownership.service.ts. The office
// is always the one of the caller's current membership (AR-13, BR-002-11).
//
// Every change is one transaction (ADR-006) that reads the caller's membership again: what the request
// knew when it began may be over. A change of the members first takes the office's turn, so that two
// of them never decide on the same state. The callback may run more than once: everything in it uses
// the session and has no effect outside the database.
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection } from 'mongoose';
import type { AccessContext } from '../access/access-context.js';
import type { OfficeRole } from '../access/domain/personas.js';
import { canonicalObjectId, isObjectIdString } from '../access/owner-filter.js';
import {
  type MemberAccounts,
  OfficeMembershipsStore,
  presentOf,
  type StoredMembership,
} from '../access/relationships/office-memberships.store.js';
import { Clock } from '../common/clock/clock.js';
import { DomainError } from '../common/errors/domain-error.js';
import { pageOfList, type PageRequest, type Paginated } from '../common/pagination/paginated.js';
import { UsersService } from '../users/users.service.js';
import { memberNow, ownerNow } from './caller-now.js';
import {
  membersSeenBy,
  type OfficeMemberView,
  ownerNameOf,
  whyOwnerStays,
} from './domain/office-members.js';
import { ownerRequestSeenBy, type OwnerRequestView } from './domain/owner-request.js';
import { OfficesRepository } from './offices.repository.js';

export interface OfficeView {
  readonly id: string;
  readonly name: string;
  readonly role: OfficeRole;
  readonly memberSince: Date;
  readonly ownerName: string | null;
  /** BR-011-39: as the caller may see it; null also for a member it does not concern. */
  readonly ownerRequest: OwnerRequestView | null;
  /** SPEC-012 BR-012-21, BR-012-28: all that a member learns of the plan (BR-012-11). */
  readonly planLapsed: boolean;
  /** Past or future; null without a lapse, or when its instant is not known (read-only by now). */
  readonly readOnlyAt: Date | null;
}

@Injectable()
export class OfficesService {
  constructor(
    private readonly offices: OfficesRepository,
    private readonly memberships: OfficeMembershipsStore,
    private readonly users: UsersService,
    @InjectConnection() private readonly connection: Connection,
    private readonly clock: Clock, // AR-24
  ) {}

  /** The office the caller is a member of, also while it is read-only (BR-011-38). */
  async view(ctx: AccessContext): Promise<OfficeView> {
    const { officeId, role, planLapsed, readOnlyAtMs } = ctx.requireOfficeMembership();
    const [office, { members, accounts }] = await Promise.all([
      this.offices.headerOf(ctx, officeId),
      this.currentMembers(ctx),
    ]);
    const own = members.find(({ accountId }) => accountId === ctx.accountId);
    // The membership ended after the context was built: answered as on the next request.
    if (office === null || !own) throw new DomainError('FORBIDDEN');
    return {
      id: officeId,
      name: office.name,
      role,
      memberSince: own.since,
      ownerName: ownerNameOf(members, accounts),
      ownerRequest: ownerRequestSeenBy(
        own.id,
        office.ownerRequest,
        presentOf(members, accounts),
        this.clock.now(),
      ),
      planLapsed,
      readOnlyAt: readOnlyAtMs === null ? null : new Date(readOnlyAtMs),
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

  /** BR-011-03: the owner gives the office another name. Refused while it is read-only (BR-011-38). */
  async rename(ctx: AccessContext, name: string): Promise<OfficeView> {
    const { officeId } = ctx.requireOfficeOwner();
    const at = this.clock.now();
    await this.connection.transaction(async (session) => {
      const owner = await ownerNow(this.memberships, ctx, officeId, session);
      await this.offices.rename(ctx, officeId, { name, by: owner.id, at }, session);
    });
    return this.view(ctx);
  }

  /**
   * BR-011-11: the owner removes another member, also from a read-only office (BR-011-38). `memberId`
   * is a membership id. One that is malformed, unknown, already over or of another office is the same
   * OFFICE_MEMBER_NOT_FOUND (BR-002-12). The owner's own row is refused as leaving is.
   */
  async removeMember(ctx: AccessContext, memberId: string): Promise<void> {
    const { officeId } = ctx.requireOfficeOwner();
    if (!isObjectIdString(memberId)) throw new DomainError('OFFICE_MEMBER_NOT_FOUND');
    const id = canonicalObjectId(memberId);
    const at = this.clock.now();
    await this.connection.transaction(async (session) => {
      await this.offices.takeMemberTurn(ctx, officeId, session);
      const owner = await ownerNow(this.memberships, ctx, officeId, session);
      if (owner.id === id) await this.refuseOwner(owner, session);
      const ending = { id, by: owner.id, how: 'removed', at } as const;
      if (!(await this.memberships.endMember(ctx, ending, session))) {
        throw new DomainError('OFFICE_MEMBER_NOT_FOUND');
      }
      await this.offices.dropOwnerRequestOfMemberAcrossOwners(officeId, id, session); // BR-011-39
    });
  }

  /** BR-011-11: a member who is not the owner leaves, also a read-only office (BR-011-38). */
  async leave(ctx: AccessContext): Promise<void> {
    const { officeId } = ctx.requireOfficeMembership();
    // BR-002-25: the support view of the account reads, and never acts for it.
    if (ctx.readOnly) throw new DomainError('FORBIDDEN');
    const at = this.clock.now();
    await this.connection.transaction(async (session) => {
      await this.offices.takeMemberTurn(ctx, officeId, session);
      const own = await memberNow(this.memberships, ctx, officeId, session);
      if (own.role === 'owner') await this.refuseOwner(own, session);
      const ending = { id: own.id, by: own.id, how: 'left', at } as const;
      await this.memberships.endMember(ctx, ending, session);
      await this.offices.dropOwnerRequestOfMemberAcrossOwners(officeId, own.id, session); // BR-011-39
    });
  }

  /** BR-011-11, BR-011-40: always throws. */
  private async refuseOwner(owner: StoredMembership, session: ClientSession): Promise<never> {
    const others = await this.memberships.otherMembersNotClosed(
      owner.officeId,
      owner.accountId ?? '',
      session,
    );
    throw new DomainError(whyOwnerStays(others.length));
  }

  private async currentMembers(
    ctx: AccessContext,
  ): Promise<{ members: StoredMembership[]; accounts: MemberAccounts }> {
    const members = await this.memberships.activeMembers(ctx);
    const accounts = await this.users.memberFactsOf(members.map((m) => m.accountId ?? ''));
    return { members, accounts };
  }
}
