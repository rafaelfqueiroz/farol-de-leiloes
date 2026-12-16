// AR-08: the only file that touches the saved-filter model. Saved filters are the account's own data
// (SPEC-002 BR-002-02): every read and write is scoped to the request's account by
// AccountScopedRepository; no office ever reaches them (DL-002-08).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model, Types } from 'mongoose';
import { AccountScopedRepository } from '../access/account-scoped.repository.js';
import type { AccessContext } from '../access/access-context.js';
import { DomainError } from '../common/errors/domain-error.js';
import { isObjectIdString } from '../access/owner-filter.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { skipOf, type PageRequest } from '../common/pagination/paginated.js';
import { SavedFilterEntity, type StoredFilterData } from './schemas/saved-filter.schema.js';

/** A saved filter as stored. */
export interface SavedFilterRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  /** BR-007-09: every filter has one since the AR-28 contract (migration 0019). */
  nameKey: string;
  /** AR-15: every filter holds one since the AR-28 contract (migration 0019). */
  slot: number;
  filters: StoredFilterData;
  /** SPEC-008 BR-008-14: absent on a filter saved before SPEC-008, which reads as off. */
  alertsEnabled?: boolean;
  alertsEnabledAt?: Date;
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

  /**
   * AR-12: JOB ONLY (the digest), never from a request. The filters with alerts on of the one
   * account the job is composing for, oldest first.
   */
  findAlertsOnOfAccountByJob(accountId: string): Promise<SavedFilterRecord[]> {
    return this.findAcrossAccountsForJob(
      { userId: { $eq: accountId }, alertsEnabled: true },
      { sort: { createdAt: 1, _id: 1 } },
    );
  }

  /** AR-15: the places the account's filters hold. */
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

  /**
   * SPEC-008 BR-008-14, BR-008-15: turns the filter's alerts ON at `at`, in one conditional update
   * that matches only a filter whose alerts are not already on (`alertsEnabled != true`, so an
   * absent path matches). Answers the filter as stored after, or null when none matched: another
   * account's, missing, malformed, or already on. Runs inside the activation's transaction
   * (ADR-006), so a request that finds them already on writes no second baseline.
   */
  async turnAlertsOn(
    ctx: AccessContext,
    id: string,
    at: Date,
    session: ClientSession,
  ): Promise<SavedFilterRecord | null> {
    return this.flipAlerts(
      ctx,
      id,
      serverOperators({ $ne: true }), // SC-10: a server-written operator, exempt from sanitizeFilter
      { $set: { alertsEnabled: true, alertsEnabledAt: at } },
      session,
    );
  }

  /** SPEC-008 BR-008-14: turns the alerts OFF (only a filter that has them on); same answers. */
  async turnAlertsOff(
    ctx: AccessContext,
    id: string,
    session: ClientSession,
  ): Promise<SavedFilterRecord | null> {
    return this.flipAlerts(
      ctx,
      id,
      true,
      { $set: { alertsEnabled: false }, $unset: { alertsEnabledAt: '' } },
      session,
    );
  }

  private async flipAlerts(
    ctx: AccessContext,
    id: string,
    from: unknown,
    update: Record<string, unknown>,
    session: ClientSession,
  ): Promise<SavedFilterRecord | null> {
    if (ctx.readOnly) throw new DomainError('FORBIDDEN');
    if (!isObjectIdString(id)) return null;
    const flipped = await this.model
      .findOneAndUpdate(this.ownedBy(ctx, { _id: { $eq: id }, alertsEnabled: from }), update, {
        returnDocument: 'after',
        session,
      })
      .lean()
      .exec();
    return flipped as SavedFilterRecord | null;
  }

  /**
   * BR-007-11, BR-008-14: deletes one of the account's filters inside the transaction that also
   * deletes its alert baseline (ADR-006); the module's not-found when none matched (AR-14).
   */
  async deleteByIdInSession(ctx: AccessContext, id: string, session: ClientSession): Promise<void> {
    if (ctx.readOnly) throw new DomainError('FORBIDDEN');
    if (isObjectIdString(id)) {
      const deleted = await this.model.deleteOne(this.ownedBy(ctx, { _id: { $eq: id } }), {
        session,
      });
      if (deleted.deletedCount > 0) return;
    }
    throw new DomainError('SAVED_FILTER_NOT_FOUND');
  }
}
