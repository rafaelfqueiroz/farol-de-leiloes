// AR-08: the only file that touches the favorite model. Favorites are the account's own data
// (SPEC-002 BR-002-02): every read and write is scoped to the request's account by
// AccountScopedRepository; no office ever reaches them (DL-002-08).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import {
  type AccountIdPage,
  AccountScopedRepository,
} from '../access/account-scoped.repository.js';
import type { AccessContext } from '../access/access-context.js';
import { isDuplicateKey } from '../common/mongo/duplicate-key.js';
import { FavoriteEntity } from './schemas/favorite.schema.js';

/** AR-37: how many times `addIfAbsent` inserts when the row that refused it keeps vanishing. */
const ADD_ATTEMPTS = 3;

/** A favorite as stored. */
export interface FavoriteRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  auctionCode: string;
  auction: Types.ObjectId;
  createdAt?: Date;
}

@Injectable()
export class FavoritesRepository extends AccountScopedRepository<FavoriteRecord> {
  constructor(@InjectModel(FavoriteEntity.name) model: Model<FavoriteEntity>) {
    super(model as unknown as Model<FavoriteRecord>);
  }

  /**
   * BR-007-04 / #158: favorites the auction once, however many requests race. The insert goes
   * first; the unique `{ userId, auctionCode }` index refuses the loser, which then reads the
   * winner's row (never an error, never a second row). Answers the account's favorite either way.
   * When the winner's row was removed again between the refusal and the read, the insert is tried
   * again (AR-37: a race never answers a 500), a bounded number of times.
   */
  async addIfAbsent(
    ctx: AccessContext,
    auctionCode: string,
    auction: Types.ObjectId,
  ): Promise<FavoriteRecord> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.create(ctx, { auctionCode, auction });
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        const winner = await this.findByCode(ctx, auctionCode);
        if (winner) return winner;
        if (attempt >= ADD_ATTEMPTS) throw error; // it keeps vanishing: the caller sees the fault
      }
    }
  }

  /** Every code the account favorited, most recent first (`_id` breaks createdAt ties). */
  async findCodes(ctx: AccessContext): Promise<string[]> {
    const favorites = await this.find(
      ctx,
      {},
      {
        select: 'auctionCode',
        sort: { createdAt: -1, _id: -1 },
      },
    );
    return favorites.map((favorite) => favorite.auctionCode);
  }

  /**
   * BR-007-05: every favorite of the account as its code and when it was added, most recent first
   * (`_id` breaks createdAt ties); light projection, so the service can order the whole list
   * before loading a page of properties.
   */
  findAddedCodes(ctx: AccessContext): Promise<Pick<FavoriteRecord, 'auctionCode' | 'createdAt'>[]> {
    return this.find(
      ctx,
      {},
      { select: 'auctionCode createdAt', sort: { createdAt: -1, _id: -1 } },
    );
  }

  /** SPEC-010 BR-010-08: every favorite of the account, newest first, for the export (paged, complete) and "my data" (`limit`). */
  findAllForExport(
    ctx: AccessContext,
    limit?: number,
  ): Promise<{ items: FavoriteRecord[]; total: number }> {
    return this.findPagedForExport(ctx, { createdAt: -1, _id: -1 }, limit);
  }

  /**
   * AR-12 / AR-31 / SPEC-010 BR-010-15: JOB ONLY. Deletes every favorite of one closed account;
   * idempotent. Never called from a request.
   */
  purgeAccountByJob(accountId: string): Promise<number> {
    return this.deleteAllOfAccountByJob(accountId);
  }

  /** AR-12: JOB ONLY (the digest). The accounts that have favorites, one page by id. */
  pageAccountIdsByJob(after: string | null, limit: number): Promise<AccountIdPage> {
    return this.pageAccountIdsAcrossAccountsForJob(after, limit);
  }

  /**
   * AR-12: JOB ONLY (the digest), never from a request. Every favorite of the one account the job
   * is composing for, oldest first.
   */
  findOfAccountByJob(accountId: string): Promise<FavoriteRecord[]> {
    return this.findAcrossAccountsForJob({ userId: { $eq: accountId } }, { sort: { _id: 1 } });
  }

  /** The account's favorite of one auction. SC-10: the code is compared by equality. */
  findByCode(ctx: AccessContext, auctionCode: string): Promise<FavoriteRecord | null> {
    return this.findOne(ctx, { auctionCode: { $eq: auctionCode } });
  }

  /** Removes the account's favorite of one auction; answers whether there was one. */
  async removeByCode(ctx: AccessContext, auctionCode: string): Promise<boolean> {
    return (await this.deleteMany(ctx, { auctionCode: { $eq: auctionCode } })) > 0;
  }
}
