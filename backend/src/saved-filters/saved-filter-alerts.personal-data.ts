// SPEC-008 / SPEC-010 BR-010-08, BR-010-09, BR-010-15 / SC-27: what the saved filters' alert
// baselines hold about an account, for the export, the "my data" view and the purge (AR-09: through
// its own repository).
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import { listSection } from '../privacy/domain/export-document.js';
import { PersonalDataRegistry } from '../privacy/registry/personal-data-registry.js';
import type {
  CollectOptions,
  PersonalDataProvider,
} from '../privacy/contracts/personal-data-provider.js';
import { SavedFilterAlertsRepository } from './saved-filter-alerts.repository.js';
import { SavedFilterAlertEntity } from './schemas/saved-filter-alert.schema.js';

@Injectable()
export class SavedFilterAlertsPersonalData implements PersonalDataProvider {
  readonly name = 'savedFilterAlerts';
  readonly models = [SavedFilterAlertEntity.name];

  constructor(
    registry: PersonalDataRegistry,
    private readonly alerts: SavedFilterAlertsRepository,
  ) {
    registry.register(this);
  }

  /**
   * Per baseline: which saved filter, when it was taken and HOW MANY property codes it holds, not
   * the codes. They are the public Caixa numbers of properties the person could already see in the
   * search; a list of tens of thousands would make the export and the "my data" view huge without
   * telling the person anything about themselves. The count is what is held about them (BR-010-08).
   */
  async collect(ctx: AccessContext, options?: CollectOptions): Promise<Record<string, unknown>> {
    const { items: found, total } = await this.alerts.findAllForExport(ctx, options?.limit);
    return listSection(
      found.map((alert) => ({
        savedFilterId: alert.savedFilterId.toHexString(),
        baselineAt: alert.baselineAt,
        knownCodes: alert.knownCodesCount,
        // SPEC-008 BR-008-17: and how many of them the filter stopped following.
        unfollowedCodes: alert.unfollowedCodesCount,
      })),
      total,
    );
  }

  async purge(userId: string): Promise<{ deleted: number }> {
    return { deleted: await this.alerts.purgeAccountByJob(userId) };
  }
}
