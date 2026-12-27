// SPEC-012 BR-012-20 seam, implemented by SPEC-011 (offices): the contacts of the CURRENT members of
// an office, read now (AR-13), for the e-mails about its plan.
//
// SPEC-009 BR-009-15: an account that is DEACTIVATED receives no notification, so an implementation
// answers the contacts of ACTIVE accounts only (a deactivated member keeps their membership,
// BR-009-16, but is not mailed).
//
// The type is here and not beside the token (subscriptions/ports/office-members.source.ts), because
// `subscriptions` will import `offices` to bind the implementation: `offices` importing it back
// would be a cycle (AR-54).
import type { OfficeRole } from '../../access/domain/personas.js';

/** Personal data (SC-15): never logged, never in an error, never in an AI prompt. */
export interface MemberContact {
  readonly email: string;
  readonly name: string;
  /** Whether the address is confirmed: the e-mail uses the name only then. */
  readonly emailVerified: boolean;
  /** BR-011-05: some e-mails go to the owner only. */
  readonly role: OfficeRole;
}

export interface OfficeMembersSource {
  memberContacts(officeId: string): Promise<readonly MemberContact[]>;
}
