// AR-08: the only file that touches the saved-filter alert model. A baseline belongs to one of the
// account's own saved filters (SPEC-002 BR-002-02): every request path is scoped to the request's
// account by AccountScopedRepository; no office ever reaches it (DL-002-08). The write methods take
// the session of the transaction the service runs them in (ADR-006).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';
import {
  type AccountIdPage,
  AccountScopedRepository,
} from '../access/account-scoped.repository.js';
import type { AccessContext } from '../access/access-context.js';
import { DomainError } from '../common/errors/domain-error.js';
import { SavedFilterAlertEntity } from './schemas/saved-filter-alert.schema.js';

/** The alert baseline of one saved filter, as stored. */
export interface SavedFilterAlertRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  savedFilterId: Types.ObjectId;
  baselineAt: Date;
  knownCodes: string[];
  unfollowedCodes?: string[];
}

/** What the export holds of a baseline: when, and HOW MANY codes (never the list, see the provider). */
export interface SavedFilterAlertSummary {
  savedFilterId: Types.ObjectId;
  baselineAt: Date;
  knownCodesCount: number;
  unfollowedCodesCount: number;
}

@Injectable()
export class SavedFilterAlertsRepository extends AccountScopedRepository<SavedFilterAlertRecord> {
  constructor(@InjectModel(SavedFilterAlertEntity.name) model: Model<SavedFilterAlertEntity>) {
    super(model as unknown as Model<SavedFilterAlertRecord>);
  }

  /** The baseline of one of the account's saved filters, or null while its alerts are off. */
  findOfFilter(ctx: AccessContext, savedFilterId: string): Promise<SavedFilterAlertRecord | null> {
    return this.findOne(ctx, { savedFilterId: { $eq: savedFilterId } });
  }

  /**
   * BR-008-15: records `knownCodes` as the baseline of the filter at `baselineAt`, replacing any
   * baseline left from an earlier activation (turning on again re-baselines). One upsert on the
   * unique `savedFilterId` index, always inside the transaction that flipped `alertsEnabled`
   * (SavedFiltersService.turnAlertsOn): that flip lets one request through, so two racing
   * activations cannot both reach this write. The callback may be re-run by the driver, so this
   * uses the session only.
   */
  async replaceBaseline(
    ctx: AccessContext,
    savedFilterId: string,
    baselineAt: Date,
    knownCodes: readonly string[],
    session: ClientSession,
  ): Promise<void> {
    if (ctx.readOnly) throw new DomainError('FORBIDDEN');
    await this.model.updateOne(
      this.ownedBy(ctx, { savedFilterId: { $eq: savedFilterId } }),
      {
        $set: { baselineAt, knownCodes: [...knownCodes] },
        // A new baseline follows all it knows (BR-008-15).
        $unset: { unfollowedCodes: '' },
        $setOnInsert: { userId: ctx.accountId, savedFilterId },
      },
      { upsert: true, session },
    );
  }

  /** BR-008-14, BR-007-11: ends the filter's alerts (off, or the filter deleted); idempotent. */
  async deleteOfFilter(
    ctx: AccessContext,
    savedFilterId: string,
    session: ClientSession,
  ): Promise<void> {
    if (ctx.readOnly) throw new DomainError('FORBIDDEN');
    await this.model.deleteMany(this.ownedBy(ctx, { savedFilterId: { $eq: savedFilterId } }), {
      session,
    });
  }

  /**
   * SPEC-010 BR-010-08: the account's baselines for the export, newest first, WITHOUT their code
   * lists (the size of each is read in the database). An account keeps at most
   * SAVED_FILTERS_MAX_PER_USER baselines, so one query is bounded (AR-35).
   */
  async findAllForExport(
    ctx: AccessContext,
    limit?: number,
  ): Promise<{ items: SavedFilterAlertSummary[]; total: number }> {
    this.ownedBy(ctx); // a support grant's view is refused here, before the database is touched
    const [items, total] = await Promise.all([
      this.model
        .aggregate<SavedFilterAlertSummary>([
          { $match: { userId: new Types.ObjectId(ctx.accountId) } },
          { $sort: { baselineAt: -1, _id: -1 } },
          ...(limit === undefined ? [] : [{ $limit: limit }]),
          {
            $project: {
              _id: 0,
              savedFilterId: 1,
              baselineAt: 1,
              knownCodesCount: { $size: { $ifNull: ['$knownCodes', []] } },
              unfollowedCodesCount: { $size: { $ifNull: ['$unfollowedCodes', []] } },
            },
          },
        ])
        .exec(),
      this.count(ctx),
    ]);
    return { items, total };
  }

  /** AR-12: JOB ONLY (the digest). The accounts with alerts on (a baseline exists only then). */
  pageAccountIdsByJob(after: string | null, limit: number): Promise<AccountIdPage> {
    return this.pageAccountIdsAcrossAccountsForJob(after, limit);
  }

  /** AR-12: JOB ONLY (the digest), never from a request. The baselines of one account. */
  findOfAccountByJob(accountId: string): Promise<SavedFilterAlertRecord[]> {
    return this.findAcrossAccountsForJob({ userId: { $eq: accountId } });
  }

  /**
   * AR-12 / SPEC-008: JOB ONLY (the digest), never from a request. Sets what one filter of the
   * account remembers, in the job's transaction (ADR-006). It matches only the baseline that was
   * read (`baselineAt`) and never inserts, so alerts turned off, or off and on again, meanwhile win.
   * False when none matched.
   */
  async saveMemoryByJob(
    accountId: string,
    savedFilterId: string,
    baselineAt: Date,
    memory: { knownCodes: readonly string[]; unfollowedCodes: readonly string[] },
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.model.updateOne(
      { userId: accountId, savedFilterId: { $eq: savedFilterId }, baselineAt },
      {
        $set: {
          knownCodes: [...memory.knownCodes],
          unfollowedCodes: [...memory.unfollowedCodes],
        },
      },
      { session },
    );
    return result.matchedCount === 1;
  }

  /**
   * AR-12 / AR-31 / SPEC-010 BR-010-15: JOB ONLY. Deletes every baseline of one closed account;
   * idempotent. Never called from a request.
   */
  purgeAccountByJob(accountId: string): Promise<number> {
    return this.deleteAllOfAccountByJob(accountId);
  }
}
