// SPEC-002 seam, plugged by SPEC-011 (offices and members). AccessContextFactory reads it on every
// request (AR-13, BR-002-15): a member removed a second ago is not a member on the next request.
//
// The real implementation is StoredMembershipSource (access/relationships/). It is NOT bound yet:
// until the PR that opens offices binds it to MEMBERSHIP_SOURCE (in AccessModule), the default says
// nobody is a member of anything, which is the safe direction to fail (BR-002-10).
//
// BR-002-21: the real binding MUST be made inside AccessModule (access.module.ts, importing
// RelationshipsStoreModule), never in another module: AccessModule is the one place the API (through
// AuthModule) and `npm run grant-admin` (GrantAdminModule) both read it from, so a binding elsewhere
// would leave one of them on this permissive default. Enforced by
// test/structural/access-source-bindings.spec.ts.

import type { OfficeRole } from '../domain/personas.js';

/** A current membership of the account in an office. A removed member has none (BR-002-16). */
export interface OfficeMembership {
  readonly officeId: string;
  /** BR-011-05: read with the membership, so a former owner loses the rights on the next request. */
  readonly role: OfficeRole;
}

export interface MembershipSource {
  /** The offices the account is a current member of, read now, never from a cache. */
  activeMemberships(accountId: string): Promise<readonly OfficeMembership[]>;
}

export const MEMBERSHIP_SOURCE = Symbol('MEMBERSHIP_SOURCE');

/** While offices are closed: no account belongs to any office. */
export class NoMembershipSource implements MembershipSource {
  activeMemberships(): Promise<readonly OfficeMembership[]> {
    return Promise.resolve([]);
  }
}
