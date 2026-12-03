// AR-08: the only file that touches the saved-filter model. Saved filters are the account's own data
// (SPEC-002 BR-002-02): every read and write is scoped to the request's account by
// AccountScopedRepository; no office ever reaches them (DL-002-08).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import { AccountScopedRepository } from '../access/account-scoped.repository.js';
import type { AccessContext } from '../access/access-context.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { skipOf, type PageRequest } from '../common/pagination/paginated.js';
import { SavedFilterEntity, type StoredFilterData } from './schemas/saved-filter.schema.js';

/** A saved filter as stored. */
export interface SavedFilterRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  /** Absent on a filter written before migration 0016 (BR-007-09). */
  nameKey?: string;
  /** Absent on a filter written before migration 0016 (AR-15). */
  slot?: number;
  filters: StoredFilterData;
  createdAt: Date;
}

@Injectable()
export class SavedFiltersRepository extends AccountScopedRepository<SavedFilterRecord> {
  constructor(@InjectModel(SavedFilterEntity.name) model: Model<SavedFilterEntity>) {
    super(model as unknown as Model<SavedFilterRecord>, 'SAVED_FILTER_NOT_FOUND');
  }

  /** AR-35: one page of the account's saved filters, newest first (`_id` breaks ties). */
  findPage(ctx: AccessContext, page: PageRequest): Promise<SavedFilterRecord[]> {
    return this.find(
      ctx,
      {},
      { sort: { createdAt: -1, _id: -1 }, skip: skipOf(page), limit: page.pageSize },
    );
  }

  /** SPEC-010 BR-010-08: every saved filter of the account, newest first, for the export. */
  findAllForExport(
    ctx: AccessContext,
    limit?: number,
  ): Promise<{ items: SavedFilterRecord[]; total: number }> {
    return this.findPagedForExport(ctx, { createdAt: -1, _id: -1 }, limit);
  }

  /**
   * AR-12 / AR-31 / SPEC-010 BR-010-15: JOB ONLY. Deletes every saved filter of one closed account;
   * idempotent. Never called from a request.
   */
  purgeAccountByJob(accountId: string): Promise<number> {
    return this.deleteAllOfAccountByJob(accountId);
  }

  /** AR-15: the places the account's filters hold (a filter without one holds none). */
  async findHeldSlots(ctx: AccessContext): Promise<number[]> {
    const held = await this.find(
      ctx,
      { slot: serverOperators({ $exists: true }) },
      { select: 'slot' },
    );
    return held.flatMap((filter) => (typeof filter.slot === 'number' ? [filter.slot] : []));
  }

  /**
   * BR-007-11: renames one of the account's filters, in one conditional update. Another account's,
   * a missing and a malformed id are the module's not-found alike (AR-14). The unique indexes
   * refuse a name already taken (E11000), which the service turns into SAVED_FILTER_NAME_TAKEN.
   */
  rename(
    ctx: AccessContext,
    id: string,
    name: string,
    nameKey: string,
  ): Promise<SavedFilterRecord> {
    return this.updateById(ctx, id, { name, nameKey });
  }
}
