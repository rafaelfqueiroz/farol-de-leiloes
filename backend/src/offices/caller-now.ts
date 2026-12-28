// SPEC-011 BR-011-05, BR-011-12: who the caller is in the office NOW, read inside a transaction that
// changes it: what the request knew when it began may be over (ADR-006).
import type { ClientSession } from 'mongoose';
import type { AccessContext } from '../access/access-context.js';
import type {
  OfficeMembershipsStore,
  StoredMembership,
} from '../access/relationships/office-memberships.store.js';
import { DomainError } from '../common/errors/domain-error.js';

type Memberships = Pick<OfficeMembershipsStore, 'activeMembershipOf'>;

/** The caller's membership of this office; over, it is answered as on the next request. */
export async function memberNow(
  memberships: Memberships,
  ctx: AccessContext,
  officeId: string,
  session: ClientSession,
): Promise<StoredMembership> {
  const own = await memberships.activeMembershipOf(ctx.accountId, session);
  if (own?.officeId !== officeId) throw new DomainError('FORBIDDEN');
  return own;
}

/** The same, for what only the owner may do (BR-011-05). */
export async function ownerNow(
  memberships: Memberships,
  ctx: AccessContext,
  officeId: string,
  session: ClientSession,
): Promise<StoredMembership> {
  const own = await memberNow(memberships, ctx, officeId, session);
  if (own.role !== 'owner') throw new DomainError('OFFICE_OWNER_REQUIRED');
  return own;
}
