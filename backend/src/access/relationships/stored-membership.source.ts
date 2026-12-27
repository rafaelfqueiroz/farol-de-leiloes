// SPEC-011 BR-011-04, BR-011-05, BR-011-12: the real MEMBERSHIP_SOURCE, read on every request
// (AR-13, BR-002-15). NOT bound yet: AccessModule keeps the default that knows no membership until
// the PR that opens offices (test/structural/offices-not-open.spec.ts holds it so).
import { Injectable } from '@nestjs/common';
import type { MembershipSource, OfficeMembership } from '../sources/membership.source.js';
import { OfficeMembershipsStore } from './office-memberships.store.js';

@Injectable()
export class StoredMembershipSource implements MembershipSource {
  constructor(private readonly memberships: OfficeMembershipsStore) {}

  async activeMemberships(accountId: string): Promise<readonly OfficeMembership[]> {
    const active = await this.memberships.activeMembershipOf(accountId);
    return active ? [{ officeId: active.officeId, role: active.role }] : [];
  }
}
