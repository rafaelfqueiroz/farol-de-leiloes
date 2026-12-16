// SPEC-008 BR-008-17: favorites as a JOB reads them, for the daily digest. It exists only for jobs
// (AR-12): no controller may import it (test/structural/controller-no-job-methods.spec.ts), and a
// job gives each account's rows to that account alone, after asking whether it may still be written
// to (BR-002-29, BR-008-11, NotificationEligibilityService). Other modules get it through
// FavoritesModule's export (AR-09).
import { Injectable } from '@nestjs/common';
import type { AccountIdPage } from '../access/account-scoped.repository.js';
import { isObjectIdString } from '../access/owner-filter.js';
import { FavoritesRepository } from './favorites.repository.js';

export interface FavoriteForJob {
  code: string;
  /** BR-008-24: nothing from before this instant is told about the property. */
  addedAt: Date;
}

@Injectable()
export class FavoritesJobReader {
  constructor(private readonly favorites: FavoritesRepository) {}

  /** The accounts that have favorites, by id after `after`, at most `limit`. */
  pageAccountIdsByJob({
    after,
    limit,
  }: {
    after: string | null;
    limit: number;
  }): Promise<AccountIdPage> {
    return this.favorites.pageAccountIdsByJob(after, limit);
  }

  /** Every favorite of one account, whatever the property's availability; none for a bad id. */
  async findOfAccountByJob(accountId: string): Promise<FavoriteForJob[]> {
    if (!isObjectIdString(accountId)) return [];
    const rows = await this.favorites.findOfAccountByJob(accountId);
    return rows.map((row) => ({
      code: row.auctionCode,
      // A row without createdAt was made when its id was: never "since forever".
      addedAt: row.createdAt ?? row._id.getTimestamp(),
    }));
  }
}
