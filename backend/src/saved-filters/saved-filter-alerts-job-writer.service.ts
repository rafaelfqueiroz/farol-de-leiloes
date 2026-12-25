// SPEC-008 BR-008-16, BR-008-17, BR-008-24: what a saved filter remembers, as a JOB writes it after a
// digest. It exists only for jobs (AR-12): no controller may import it
// (test/structural/controller-no-job-methods.spec.ts), and the account and filter ids come from what
// the job itself read. Other modules get it through SavedFiltersModule's export (AR-09). The codes
// and the account id are never logged (SC-15).
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { SavedFilterAlertsRepository } from './saved-filter-alerts.repository.js';

@Injectable()
export class SavedFilterAlertsJobWriter {
  constructor(private readonly alerts: SavedFilterAlertsRepository) {}

  /**
   * In the caller's transaction. False, and nothing written, when the filter's baseline is no longer
   * the one of `baselineAt`: the alerts were turned off, or off and on again.
   */
  saveByJob(
    session: ClientSession,
    accountId: string,
    filterId: string,
    baselineAt: Date,
    memory: { knownCodes: readonly string[]; unfollowedCodes: readonly string[] },
  ): Promise<boolean> {
    return this.alerts.saveMemoryByJob(accountId, filterId, baselineAt, memory, session);
  }
}
