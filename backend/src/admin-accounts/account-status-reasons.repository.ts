// SPEC-009 BR-009-15, BR-009-17, SPEC-010 BR-010-15 / AR-08: the only file that touches the
// accountStatusReasons model. It adds a text (in the transaction of the status change), reads the
// texts of one account's history, and deletes an account's texts for the purge job. Nothing edits one
// (test/structural/account-status-events-append-only.spec.ts holds it).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';
import { isObjectIdString } from '../access/owner-filter.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import {
  type AccountStatusReasonDocument,
  AccountStatusReasonEntity,
} from './schemas/account-status-reason.schema.js';

/** One text to add; ids as hex strings (validated by the caller). */
export interface NewAccountStatusReason {
  readonly eventId: string;
  readonly userId: string;
  readonly text: string;
}

@Injectable()
export class AccountStatusReasonsRepository {
  constructor(
    @InjectModel(AccountStatusReasonEntity.name)
    private readonly reasons: Model<AccountStatusReasonDocument>,
  ) {}

  /** Inserts the text of one entry, within the status change's transaction when `session` is given. */
  async add(reason: NewAccountStatusReason, session?: ClientSession): Promise<void> {
    await this.reasons.create(
      [
        {
          eventId: new Types.ObjectId(reason.eventId),
          userId: new Types.ObjectId(reason.userId),
          text: reason.text,
        },
      ],
      session ? { session } : {},
    );
  }

  /** The texts still stored for these entries of the account, by entry id. */
  async textsOf(userId: string, eventIds: readonly string[]): Promise<Map<string, string>> {
    if (!isObjectIdString(userId) || eventIds.length === 0) return new Map();
    const rows = await this.reasons
      .find({
        userId: { $eq: new Types.ObjectId(userId) },
        eventId: serverOperators({ $in: eventIds.map((id) => new Types.ObjectId(id)) }),
      })
      .lean()
      .exec();
    return new Map(rows.map((row) => [row.eventId.toHexString(), row.text]));
  }

  /**
   * SPEC-010 BR-010-15: deletes every text written ABOUT the account, for the purge job. Idempotent:
   * with nothing left it deletes nothing. A job method: never called from a request (AR-31).
   */
  async purgeAccountByJob(userId: string): Promise<number> {
    if (!isObjectIdString(userId)) return 0;
    const result = await this.reasons
      .deleteMany({ userId: { $eq: new Types.ObjectId(userId) } })
      .exec();
    return result.deletedCount;
  }
}
