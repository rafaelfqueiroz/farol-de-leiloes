// SPEC-011, SPEC-010 BR-010-08, BR-010-10, BR-010-16 / SC-27: what offices hold about an account: its
// memberships. The export has the person's own ones and nothing about a colleague. The purge deletes
// no office and no row: it clears the account on each row, so what is left says that somebody was
// there and nothing says who.
//
// The export names the office as it is called NOW, renames included, also to a person who has left it:
// the name is the office's, and nothing keeps the one it had (decided by the product's owner,
// 2026-12-27).
//
// `offices` needs no provider: it holds no account id, and its name is the office's (BR-010-16).
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import {
  OFFICE_MEMBERSHIP_MODEL,
  OfficeMembershipsStore,
} from '../access/relationships/office-memberships.store.js';
import { Clock } from '../common/clock/clock.js';
import type { PersonalDataProvider } from '../privacy/contracts/personal-data-provider.js';
import { PersonalDataRegistry } from '../privacy/registry/personal-data-registry.js';
import { OfficesRepository } from './offices.repository.js';

@Injectable()
export class OfficeMembershipsPersonalData implements PersonalDataProvider {
  readonly name = 'officeMemberships';
  readonly models = [OFFICE_MEMBERSHIP_MODEL];

  constructor(
    registry: PersonalDataRegistry,
    private readonly memberships: OfficeMembershipsStore,
    private readonly offices: OfficesRepository,
    private readonly clock: Clock, // AR-24
  ) {
    registry.register(this);
  }

  async collect(ctx: AccessContext): Promise<Record<string, unknown>> {
    const memberships = await this.memberships.membershipsOfAccount(ctx.accountId);
    const names = await this.offices.namesAcrossOwners(memberships.map((held) => held.officeId));
    return {
      items: memberships.map(({ officeId, role, periods, ownerRequestEmailAt }) => ({
        officeName: names.get(officeId) ?? null,
        role,
        periods: periods.map(({ joinedAt, endedAt }) => ({ joinedAt, endedAt })),
        // BR-011-39: when they were asked, not by whom (BR-010-10).
        lastOwnershipRequestEmailAt: ownerRequestEmailAt,
      })),
    };
  }

  async purge(userId: string): Promise<{ deleted: number }> {
    return { deleted: await this.memberships.detachAccount(userId, this.clock.now()) };
  }
}
