// AR-08: the only file that touches the digest delivery model. A row is the account's own data
// (SPEC-002 BR-002-02): written by the digest job for that account, read by no request but the
// account's own data export. Every job write is one conditional operation (ADR-006): the claim is
// won by one caller (SPEC-008 BR-008-23, BR-008-28), and what follows it matches its token.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';
import type { AccessContext } from '../../access/access-context.js';
import { AccountScopedRepository } from '../../access/account-scoped.repository.js';
import { isDuplicateKey } from '../../common/mongo/duplicate-key.js';
import { serverOperators } from '../../common/mongo/query-safety.js';
import {
  DigestDeliveryEntity,
  type DigestDeliveryOutcome,
  type DigestDeliveryState,
} from './schemas/digest-delivery.schema.js';
import type { DigestRunKind } from './schemas/digest-run.schema.js';

export interface DigestDeliveryRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  cutoffAt: Date | null;
  day: string | null;
  importRunId: Types.ObjectId | null;
  state: DigestDeliveryState;
  outcome: DigestDeliveryOutcome | null;
  attempts: number;
  nextAttemptAt: Date | null;
  runUpTo: Date | null;
  memoryBehind: boolean;
  claimToken: string | null;
  leaseUntil: Date | null;
  failedDays: number;
}

export interface DigestClaim {
  kind: DigestRunKind;
  /** The run's Brasília day. */
  day: string;
  upTo: Date;
  importRunId: string | null;
  token: string;
  now: Date;
  leaseUntil: Date;
}

/** What a claim that is over clears. */
const RELEASED = { claimToken: null, leaseUntil: null };

@Injectable()
export class DigestDeliveriesRepository extends AccountScopedRepository<DigestDeliveryRecord> {
  constructor(@InjectModel(DigestDeliveryEntity.name) model: Model<DigestDeliveryEntity>) {
    super(model as unknown as Model<DigestDeliveryRecord>);
  }

  /**
   * AR-12: JOB ONLY. Takes the account's row for this run, creating it the first time; null when
   * it may not be taken. The unique userId settles two first claims.
   *
   * For a SEND: null while another caller's lease holds, once the day's digest is done or given up,
   * and while a retry is not due. A first run (PRIME) starts over: it takes any row it has not
   * recorded yet, whatever an earlier run left pending on it.
   *
   * `attempts` counts the claims of this run; `failedDays` the days in a row before `day` that
   * ended without the digest being done (a day left unfinished is counted when the next one
   * claims, one given up was counted then).
   */
  async claimByJob(accountId: string, claim: DigestClaim): Promise<DigestDeliveryRecord | null> {
    const { kind, day, upTo, now } = claim;
    const filter: Record<string, unknown> =
      kind === 'PRIME'
        ? { userId: accountId, $nor: [{ state: 'DONE', cutoffAt: upTo }] }
        : {
            userId: accountId,
            $nor: [{ state: 'SENDING', leaseUntil: serverOperators({ $gt: now }) }],
            $or: [
              { day: serverOperators({ $ne: day }) },
              { state: 'RETRY', nextAttemptAt: serverOperators({ $lte: now }) },
              { state: 'SENDING' },
            ],
          };
    const sameDay = { $eq: ['$day', day] };
    const failedDays = { $ifNull: ['$failedDays', 0] };
    try {
      return await this.model
        .findOneAndUpdate(
          filter,
          [
            {
              $set: {
                attempts: { $cond: [{ $eq: ['$runUpTo', upTo] }, { $add: ['$attempts', 1] }, 1] },
                failedDays: {
                  $cond: [
                    { $in: ['$state', ['SENDING', 'RETRY']] },
                    { $cond: [sameDay, failedDays, { $add: [failedDays, 1] }] },
                    failedDays,
                  ],
                },
              },
            },
            {
              $set: {
                day,
                runUpTo: upTo,
                state: 'SENDING',
                outcome: null,
                claimToken: { $literal: claim.token },
                leaseUntil: claim.leaseUntil,
                nextAttemptAt: null,
                importRunId: claim.importRunId ? new Types.ObjectId(claim.importRunId) : null,
                cutoffAt: { $ifNull: ['$cutoffAt', null] },
                createdAt: { $ifNull: ['$createdAt', now] },
                updatedAt: now,
              },
            },
          ],
          { upsert: true, returnDocument: 'after', updatePipeline: true, timestamps: false },
        )
        .lean<DigestDeliveryRecord>()
        .exec();
    } catch (error) {
      if (isDuplicateKey(error)) return null;
      throw error;
    }
  }

  /** The claim of `token`, and no other: false when it was lost. */
  private async settle(
    accountId: string,
    token: string,
    update: Record<string, unknown>,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await this.model.updateOne(
      { userId: accountId, claimToken: { $eq: token }, state: 'SENDING' },
      update,
      { session },
    );
    return result.matchedCount === 1;
  }

  /** AR-12: JOB ONLY. Extends the lease just before the send; false: send nothing. */
  renewLeaseByJob(accountId: string, token: string, leaseUntil: Date): Promise<boolean> {
    return this.settle(accountId, token, { $set: { leaseUntil } });
  }

  /**
   * AR-12: JOB ONLY. The digest of this window is done (sent, empty, not to be sent, or recorded by
   * a first run). `day` is null after a first run, which sends nothing that day. `memoryBehind`: the
   * filters' memories were not written with it, because nothing could be composed.
   */
  completeByJob(
    accountId: string,
    token: string,
    done: {
      outcome: DigestDeliveryOutcome;
      cutoffAt: Date;
      day: string | null;
      memoryBehind?: true;
    },
    session: ClientSession,
  ): Promise<boolean> {
    const set = {
      memoryBehind: false,
      ...done,
      ...RELEASED,
      state: 'DONE',
      failedDays: 0,
      nextAttemptAt: null,
    };
    return this.settle(accountId, token, { $set: set }, session);
  }

  /** AR-12: JOB ONLY. To be tried again at `nextAttemptAt`, the same day. */
  retryByJob(
    accountId: string,
    token: string,
    nextAttemptAt: Date,
    countsAttempt: boolean,
    session?: ClientSession,
  ): Promise<boolean> {
    return this.settle(
      accountId,
      token,
      {
        $set: { ...RELEASED, state: 'RETRY', nextAttemptAt },
        ...(countsAttempt ? {} : { $inc: { attempts: -1 } }),
      },
      session,
    );
  }

  /**
   * AR-12: JOB ONLY. Given up for the day. The window stays where it was, unless `skipTo` moves it
   * to the present (digest-policy.ts), `memoryBehind` then saying the memories were not written.
   * `day` is null after a first run.
   */
  failByJob(
    accountId: string,
    token: string,
    failed: { failedDays: number; skipTo?: Date; memoryBehind?: boolean; day: string | null },
    session: ClientSession,
  ): Promise<boolean> {
    const set = {
      ...RELEASED,
      state: 'FAILED',
      nextAttemptAt: null,
      day: failed.day,
      failedDays: failed.failedDays,
      ...(failed.skipTo ? { cutoffAt: failed.skipTo, memoryBehind: failed.memoryBehind } : {}),
    };
    return this.settle(accountId, token, { $set: set }, session);
  }

  /**
   * AR-12: JOB ONLY, for an account that is closed or gone: what its row still had to send is
   * settled as not to be sent, so no run waits for it. A claim whose lease holds is left to its
   * holder. Never creates a row.
   */
  async closePendingByJob(accountId: string, now: Date): Promise<void> {
    await this.model.updateOne(
      {
        userId: accountId,
        $or: [{ state: 'RETRY' }, { state: 'SENDING', leaseUntil: serverOperators({ $lte: now }) }],
      },
      {
        $set: {
          ...RELEASED,
          state: 'DONE',
          outcome: 'NOT_ELIGIBLE',
          nextAttemptAt: null,
          failedDays: 0,
        },
      },
    );
  }

  /**
   * AR-12: JOB ONLY. The accounts of the run day `day` that are to be tried now: a retry that is
   * due, or a claim whose lease ran out (the process stopped). At most `limit` (AR-35).
   */
  async findDueByJob(day: string, now: Date, limit: number): Promise<string[]> {
    const rows = await this.findAcrossAccountsForJob(
      {
        day,
        state: serverOperators({ $in: ['RETRY', 'SENDING'] }),
        $or: [
          { state: 'RETRY', nextAttemptAt: serverOperators({ $lte: now }) },
          { state: 'SENDING', leaseUntil: serverOperators({ $lte: now }) },
        ],
      },
      { sort: { userId: 1 }, limit },
    );
    return rows.map((row) => row.userId.toString());
  }

  /** AR-12: JOB ONLY. Whether any account of the run day `day` is still to be settled. */
  async hasPendingByJob(day: string): Promise<boolean> {
    const rows = await this.findAcrossAccountsForJob(
      { day, state: serverOperators({ $in: ['RETRY', 'SENDING'] }) },
      { limit: 1 },
    );
    return rows.length > 0;
  }

  /**
   * AR-12: JOB ONLY, at the end of a first run (PRIME) that started at `upTo`: every row that
   * neither that run nor a later one claimed (the account follows nothing now, or was skipped) is
   * closed as the others are: nothing pending, no failed day, cut off at the start. Answers how
   * many.
   */
  closeRestByJob(upTo: Date): Promise<number> {
    return this.updateAcrossAccountsForJob(
      { $or: [{ runUpTo: null }, { runUpTo: serverOperators({ $lt: upTo }) }] },
      {
        ...RELEASED,
        state: 'DONE',
        outcome: 'PRIMED',
        cutoffAt: upTo,
        nextAttemptAt: null,
        failedDays: 0,
        memoryBehind: false,
      },
    );
  }

  /** SPEC-010 BR-010-08: the account's row, for the export. */
  findAllForExport(
    ctx: AccessContext,
    limit?: number,
  ): Promise<{ items: DigestDeliveryRecord[]; total: number }> {
    return this.findPagedForExport(ctx, { _id: 1 }, limit);
  }

  /**
   * AR-12 / AR-31 / SPEC-010 BR-010-15: JOB ONLY. Deletes a closed account's row; idempotent. Never
   * from a request.
   */
  purgeAccountByJob(accountId: string): Promise<number> {
    return this.deleteAllOfAccountByJob(accountId);
  }
}
