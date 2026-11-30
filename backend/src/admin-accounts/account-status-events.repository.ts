// SPEC-009 BR-009-16, BR-009-17 / AR-30, AR-08: the only file that touches the accountStatusEvents
// model. It exposes `append` and the read of one account's history, and nothing else: no update, no
// delete (held by test/structural/account-status-events-append-only.spec.ts). `append` takes the
// transaction session of the status change, so an entry exists if and only if the change committed.
// The text of an entry is not here: AccountStatusReasonsRepository (the purge deletes it).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';
import { isObjectIdString } from '../access/owner-filter.js';
import type { StatusAction } from './domain/account-status-change.js';
import {
  type AccountStatusEventDocument,
  AccountStatusEventEntity,
} from './schemas/account-status-event.schema.js';

/** One entry to append; ids as hex strings (validated by the caller), `at` from the Clock. */
export interface NewAccountStatusEvent {
  readonly userId: string;
  readonly action: StatusAction;
  readonly adminUserId: string;
  /** Whether a reason or a note is stored with this entry. */
  readonly hasReason: boolean;
  readonly at: Date;
}

/** An entry as the service reads it: plain values, ids as hex strings (AR-09). */
export interface StoredAccountStatusEvent {
  readonly id: string;
  readonly action: StatusAction;
  readonly adminUserId: string;
  readonly hasReason: boolean;
  readonly at: Date;
}

/** BR-009-13: the record shows the latest entries; a long history is cut at this many. */
export const HISTORY_LIMIT = 100;

@Injectable()
export class AccountStatusEventsRepository {
  constructor(
    @InjectModel(AccountStatusEventEntity.name)
    private readonly events: Model<AccountStatusEventDocument>,
  ) {}

  /**
   * Inserts one entry, within the status change's transaction when `session` is given; answers its id,
   * which the entry's text is stored under.
   */
  async append(entry: NewAccountStatusEvent, session?: ClientSession): Promise<string> {
    const id = new Types.ObjectId();
    await this.events.create(
      [
        {
          _id: id,
          userId: new Types.ObjectId(entry.userId),
          action: entry.action,
          adminUserId: new Types.ObjectId(entry.adminUserId),
          hasReason: entry.hasReason,
          at: entry.at,
        },
      ],
      session ? { session } : {},
    );
    return id.toHexString();
  }

  /** The account's history, newest first, at most HISTORY_LIMIT entries. */
  async historyOf(userId: string): Promise<StoredAccountStatusEvent[]> {
    if (!isObjectIdString(userId)) return [];
    const rows = await this.events
      .find({ userId: { $eq: new Types.ObjectId(userId) } })
      .sort({ at: -1, _id: -1 })
      .limit(HISTORY_LIMIT)
      .lean()
      .exec();
    return rows.map((row) => ({
      id: row._id.toHexString(),
      action: row.action,
      adminUserId: row.adminUserId.toHexString(),
      hasReason: row.hasReason,
      at: row.at,
    }));
  }
}
