// SPEC-011: who is a member of which office, the one service over `officeMemberships` (AR-09). It is
// in `access` because authorization reads it on every request (StoredMembershipSource), and
// `npm run grant-admin`, which loads no feature module, must read the same facts (BR-002-21).
//
// It answers plain values, never a stored document. Except `activeMembers` and `endMember`, its
// methods take no AccessContext: they serve the source the context is built from, transactions that
// make a person a member, and jobs. An office or account id given to them comes from the server's own
// state, never from a request (BR-002-11).
import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { UsersService } from '../../users/users.service.js';
import type { AccessContext } from '../access-context.js';
import type { OfficeRole } from '../domain/personas.js';
import {
  OfficeMembershipsRepository,
  type OfficeMembershipRecord,
} from './office-memberships.repository.js';
import {
  type MembershipEnding,
  OfficeMembershipEntity,
} from './schemas/office-membership.schema.js';

/** The registered model, for the personal-data provider of `offices` (SC-27), which may not import it. */
export const OFFICE_MEMBERSHIP_MODEL = OfficeMembershipEntity.name;

/** BR-011-07: enough for no two members of one office to meet; the unique index settles the rest. */
const CODE_BYTES = 5;

export interface MembershipPeriod {
  readonly joinedAt: Date;
  /** Null while the period is open. */
  readonly endedAt: Date | null;
  /** The membership that ended it; null while it is open, or when the platform ended it. */
  readonly endedBy: string | null;
  readonly endedHow: MembershipEnding | null;
}

export interface StoredMembership {
  /** The membership id: how the office's records and routes name the person (BR-011-07). */
  readonly id: string;
  readonly officeId: string;
  /** Null once the account's data was erased (BR-010-16). */
  readonly accountId: string | null;
  readonly role: OfficeRole;
  readonly code: string;
  readonly active: boolean;
  /** Oldest first. */
  readonly periods: readonly MembershipPeriod[];
  /** When the last period began: "member since", while active. */
  readonly since: Date;
}

export interface JoinOffice {
  readonly officeId: string;
  readonly accountId: string;
  readonly role: OfficeRole;
  /** From the injected Clock (AR-24). */
  readonly at: Date;
}

/**
 * BR-002-21: the account is not active, or is an admin, so it may not have a relationship. Thrown
 * inside the caller's transaction, which aborts. It carries no id (SC-15).
 */
export class RelationshipRefusedError extends Error {
  override readonly name = 'RelationshipRefusedError';

  constructor() {
    super('The account is not active or is an admin: it may not join an office (BR-002-21)');
  }
}

@Injectable()
export class OfficeMembershipsStore {
  constructor(
    private readonly memberships: OfficeMembershipsRepository,
    private readonly users: UsersService,
  ) {}

  /**
   * Makes the account a member, inside the caller's transaction. It first writes the account's
   * marker (`UsersService.recordRelationshipChange`) and throws RelationshipRefusedError when the
   * account may not have a relationship (BR-002-21). Whoever returns keeps their code. It also
   * throws when the account is already a member of an office (BR-011-04) or the office already has an
   * owner (BR-011-39). Whatever it throws, the transaction must abort.
   *
   * It does not take the office's turn (`offices.memberChangeCount`): this module knows no office. A
   * caller that adds somebody to an office with members takes it first, as `endMember`'s does.
   */
  async join(join: JoinOffice, session: ClientSession): Promise<StoredMembership> {
    if (!(await this.users.recordRelationshipChange(join.accountId, session))) {
      throw new RelationshipRefusedError();
    }
    const code = randomBytes(CODE_BYTES).toString('hex');
    return toMembership(await this.memberships.joinAcrossOwners({ ...join, code }, session));
  }

  /**
   * BR-011-07, BR-011-11: ends the active membership `id` of a plain member of the caller's office,
   * also when the office is read-only (BR-011-38), and answers whether there was one. `by` is the
   * membership that ends it: the owner's, or the person's own. Inside the caller's transaction, which
   * has taken the office's turn and read again that `by` may do it.
   */
  endMember(
    ctx: AccessContext,
    ending: { id: string; by: string; how: 'removed' | 'left'; at: Date },
    session: ClientSession,
  ): Promise<boolean> {
    return this.memberships.endMemberEvenReadOnly(ctx, ending, session);
  }

  /** AR-12: the current members of the office of the request. */
  async activeMembers(ctx: AccessContext): Promise<StoredMembership[]> {
    return (await this.memberships.find(ctx, { status: { $eq: 'active' } })).map(toMembership);
  }

  /** The current members of an office, whatever the state of their accounts. */
  async activeMembersOf(officeId: string, session?: ClientSession): Promise<StoredMembership[]> {
    const members = await this.memberships.findActiveOfOfficeAcrossOwners(officeId, session);
    return members.map(toMembership);
  }

  /** BR-011-04: the account's one current membership, or null. */
  async activeMembershipOf(
    accountId: string,
    session?: ClientSession,
  ): Promise<StoredMembership | null> {
    const [active] = await this.memberships.findOfAccountAcrossOwners(accountId, {
      status: 'active',
      session,
    });
    return active ? toMembership(active) : null;
  }

  /** Every membership of the account, ended ones included, until its data is erased. */
  async membershipsOfAccount(accountId: string): Promise<StoredMembership[]> {
    return (await this.memberships.findOfAccountAcrossOwners(accountId)).map(toMembership);
  }

  /**
   * The office's current members other than this account whose own account is not closed. A
   * deactivated colleague counts: the account can come back (BR-009-16).
   */
  async otherMembersNotClosed(
    officeId: string,
    accountId: string,
    session?: ClientSession,
  ): Promise<StoredMembership[]> {
    const others = (await this.activeMembersOf(officeId, session)).filter(
      (member) => member.accountId !== null && member.accountId !== accountId,
    );
    const accounts = await this.users.memberFactsOf(
      others.map(({ accountId: id }) => id ?? ''),
      session,
    );
    return others.filter(({ accountId: id }) => {
      const account = accounts.get(id ?? '');
      return account !== undefined && account.status !== 'closed';
    });
  }

  /** BR-010-16: for the purge of a closed account; the rows stay. Answers how many it cleared. */
  detachAccount(accountId: string, at: Date): Promise<number> {
    return this.memberships.detachAccountByJob(accountId, at);
  }
}

function toMembership(record: OfficeMembershipRecord): StoredMembership {
  const periods = record.periods.map((period) => ({
    joinedAt: period.joinedAt,
    endedAt: period.endedAt ?? null,
    endedBy: period.endedBy?.toHexString() ?? null,
    endedHow: period.endedHow ?? null,
  }));
  const last = periods[periods.length - 1];
  if (!last) throw new Error(`Membership ${record._id.toHexString()} has no period`);
  return {
    id: record._id.toHexString(),
    officeId: record.ownerId.toHexString(),
    accountId: record.userId?.toHexString() ?? null,
    role: record.role,
    code: record.code,
    active: record.status === 'active',
    periods,
    since: last.joinedAt,
  };
}
