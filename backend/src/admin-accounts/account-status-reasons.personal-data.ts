// SPEC-010 BR-010-15 / SC-27, SPEC-009 question Q7 of #9: the free text an admin wrote about an
// account is deleted when the account is purged. The history entries themselves (admin, action, time)
// stay (BR-009-16; privacy/registry/retained-models.ts).
//
// PURGE ONLY. The account's export and "my data" view are as they were: the history of deactivations
// and reactivations, its texts included, was never part of them, and the owner has not decided
// otherwise (SECURITY §9).
import { Injectable } from '@nestjs/common';
import type { PurgeOnlyPersonalDataProvider } from '../privacy/contracts/personal-data-provider.js';
import { PersonalDataRegistry } from '../privacy/registry/personal-data-registry.js';
import { AccountStatusReasonsRepository } from './account-status-reasons.repository.js';
import { AccountStatusReasonEntity } from './schemas/account-status-reason.schema.js';

@Injectable()
export class AccountStatusReasonsPersonalData implements PurgeOnlyPersonalDataProvider {
  readonly name = 'accountStatusReasons';
  readonly models = [AccountStatusReasonEntity.name];
  readonly notExported =
    'The account status history is not in the export (SPEC-009; no owner decision to add it, SECURITY §9)';

  constructor(
    registry: PersonalDataRegistry,
    private readonly reasons: AccountStatusReasonsRepository,
  ) {
    registry.register(this);
  }

  async purge(userId: string): Promise<{ deleted: number }> {
    return { deleted: await this.reasons.purgeAccountByJob(userId) };
  }
}
