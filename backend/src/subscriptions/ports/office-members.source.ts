// SPEC-012 BR-012-20 seam: who is in an office and how to write to them. Its owner is told when a
// renewal payment fails. The interface and what it promises are in
// offices/contracts/office-members.source.ts; the real implementation is StoredOfficeMembersSource
// (offices/).
//
// Until the PR that opens offices binds it to OFFICE_MEMBERS_SOURCE (in SubscriptionsModule), the
// default knows no member: nobody is emailed, and the loss is logged as a count (SC-15).
import { Logger } from '@nestjs/common';
import type {
  MemberContact,
  OfficeMembersSource,
} from '../../offices/contracts/office-members.source.js';

export const OFFICE_MEMBERS_SOURCE = Symbol('OFFICE_MEMBERS_SOURCE');

/** While offices are closed: no office has a member. */
export class NoOfficeMembersSource implements OfficeMembersSource {
  private readonly logger = new Logger(NoOfficeMembersSource.name);

  memberContacts(): Promise<readonly MemberContact[]> {
    this.logger.warn('OFFICE_MEMBERS_SOURCE is not bound (SPEC-011): 0 member contacts');
    return Promise.resolve([]);
  }
}
