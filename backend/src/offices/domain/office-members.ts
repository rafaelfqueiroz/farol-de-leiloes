// SPEC-011 BR-011-07, BR-011-14: what a member of an office sees of its people. Pure (AR-05).
import type { OfficeRole } from '../../access/domain/personas.js';

/** A current membership of the office. */
export interface CurrentMember {
  readonly id: string;
  readonly accountId: string | null;
  readonly role: OfficeRole;
  readonly since: Date;
}

/** What is read of a member's account. */
export interface MemberAccount {
  readonly name: string;
  readonly email: string;
  readonly status: string;
}

export interface OfficeMemberView {
  /** The membership id, never the account's (BR-011-07). */
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: OfficeRole;
  readonly since: Date;
  /** Whether it is the person asking. */
  readonly isCaller: boolean;
  /** Only the owner is told (BR-011-14): for anybody else the field does not exist. */
  readonly accountDeactivated?: boolean;
}

/**
 * The account of a member who is still there. A closed account has left for good, even in the moment
 * before its membership is ended: it is never shown.
 */
function accountOf(
  member: CurrentMember,
  accounts: ReadonlyMap<string, MemberAccount>,
): MemberAccount | undefined {
  const account = member.accountId === null ? undefined : accounts.get(member.accountId);
  return account?.status === 'closed' ? undefined : account;
}

/** The members as `viewer` may see them: the owner first, then whoever has been there longest. */
export function membersSeenBy(
  viewer: { readonly accountId: string; readonly role: OfficeRole },
  members: readonly CurrentMember[],
  accounts: ReadonlyMap<string, MemberAccount>,
): OfficeMemberView[] {
  return members
    .flatMap((member): OfficeMemberView[] => {
      const account = accountOf(member, accounts);
      if (!account) return [];
      return [
        {
          id: member.id,
          name: account.name,
          email: account.email,
          role: member.role,
          since: member.since,
          isCaller: member.accountId === viewer.accountId,
          ...(viewer.role === 'owner'
            ? { accountDeactivated: account.status === 'deactivated' }
            : {}),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(b.role === 'owner') - Number(a.role === 'owner') ||
        a.since.getTime() - b.since.getTime() ||
        a.id.localeCompare(b.id),
    );
}

/** The owner's name, or null while the office has no owner whose account is still there. */
export function ownerNameOf(
  members: readonly CurrentMember[],
  accounts: ReadonlyMap<string, MemberAccount>,
): string | null {
  const owner = members.find(({ role }) => role === 'owner');
  return (owner && accountOf(owner, accounts)?.name) ?? null;
}

/**
 * Why the owner can neither leave nor be removed. `otherMembers`: how many others are in the office
 * with an account that is not closed; a deactivated one counts, because it can come back.
 */
export function whyOwnerStays(
  otherMembers: number,
): 'OFFICE_HANDOVER_REQUIRED' | 'OFFICE_LAST_MEMBER' {
  return otherMembers > 0 ? 'OFFICE_HANDOVER_REQUIRED' : 'OFFICE_LAST_MEMBER';
}

/**
 * Why the account of a member cannot be closed yet, or null. `otherAccounts`: the status of the account
 * of everybody else in the office.
 *
 * The holder who owns the office waits while anybody else is there, because they can pass the
 * ownership or remove the others (BR-011-40, BR-010-13). A deactivated owner can do neither, so an
 * admin waits only for somebody who could take the office over: a colleague whose account is active
 * (BR-009-22). One code each: what to do about it is not the same.
 */
export function whyClosureWaits(
  role: OfficeRole,
  closedBy: 'holder' | 'admin',
  otherAccounts: readonly string[],
): 'ACCOUNT_OWNS_OFFICE_WITH_MEMBERS' | 'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER' | null {
  if (role !== 'owner') return null;
  if (closedBy === 'admin') {
    return otherAccounts.includes('active') ? 'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER' : null;
  }
  return otherAccounts.some((status) => status !== 'closed')
    ? 'ACCOUNT_OWNS_OFFICE_WITH_MEMBERS'
    : null;
}
