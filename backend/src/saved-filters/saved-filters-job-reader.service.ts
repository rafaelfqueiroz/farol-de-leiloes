// SPEC-008 BR-008-14..17: saved filters with alerts on as a JOB reads them, for the daily digest. It
// exists only for jobs (AR-12): no controller may import it
// (test/structural/controller-no-job-methods.spec.ts), and a job gives each account's rows to that
// account alone, after asking whether it may still be written to (BR-002-29, BR-008-11). Other
// modules get it through SavedFiltersModule's export (AR-09). The name is the user's text and the
// account id is the user's: neither is ever logged (SC-15).
import { Injectable } from '@nestjs/common';
import type { AccountIdPage } from '../access/account-scoped.repository.js';
import { isObjectIdString } from '../access/owner-filter.js';
import type { FilterData } from './interfaces/saved-filter.interface.js';
import { SavedFilterAlertsRepository } from './saved-filter-alerts.repository.js';
import { fromStoredFilterData } from './saved-filters.mapper.js';
import { SavedFiltersRepository } from './saved-filters.repository.js';

export interface AlertFilterForJob {
  accountId: string;
  filterId: string;
  name: string;
  /** As saved; it becomes a query only through `toSearchQuery` (AR-33). */
  criteria: FilterData;
  /** When the alerts were last turned on. */
  enabledAt: Date;
  /** BR-008-15, BR-008-16: already reported or baselined. */
  knownCodes: string[];
  /** BR-008-17: known codes no longer followed. */
  unfollowedCodes: string[];
  /** The baseline these lists were read from; a write of them must find the same one. */
  baselineAt: Date;
}

@Injectable()
export class SavedFiltersJobReader {
  constructor(
    private readonly savedFilters: SavedFiltersRepository,
    private readonly alerts: SavedFilterAlertsRepository,
  ) {}

  /** The accounts that have alerts on, by id after `after`, at most `limit`. */
  pageAccountIdsByJob({
    after,
    limit,
  }: {
    after: string | null;
    limit: number;
  }): Promise<AccountIdPage> {
    return this.alerts.pageAccountIdsByJob(after, limit);
  }

  /**
   * One account's filters with alerts on, oldest first; none for a bad id. A filter without a
   * baseline is left out: with nothing known every match would be reported new (DL-008-05).
   */
  async findAlertFiltersOfAccountByJob(accountId: string): Promise<AlertFilterForJob[]> {
    if (!isObjectIdString(accountId)) return [];
    const [filters, baselines] = await Promise.all([
      this.savedFilters.findAlertsOnOfAccountByJob(accountId),
      this.alerts.findOfAccountByJob(accountId),
    ]);
    const baselineOf = new Map(
      baselines.map((baseline) => [baseline.savedFilterId.toString(), baseline]),
    );
    return filters.flatMap((filter): AlertFilterForJob[] => {
      const filterId = filter._id.toString();
      const baseline = baselineOf.get(filterId);
      if (!baseline) return [];
      return [
        {
          accountId,
          filterId,
          name: filter.name,
          criteria: fromStoredFilterData(filter.filters),
          enabledAt: filter.alertsEnabledAt ?? baseline.baselineAt,
          knownCodes: baseline.knownCodes,
          unfollowedCodes: baseline.unfollowedCodes ?? [],
          baselineAt: baseline.baselineAt,
        },
      ];
    });
  }
}
