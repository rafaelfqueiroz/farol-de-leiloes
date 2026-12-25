// AR-08: the only file that touches the notification preference model. Preferences are the account's
// own data (SPEC-002 BR-002-02): every request path is scoped to the request's account by
// AccountScopedRepository; no office ever reaches them (DL-002-08).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model, Types } from 'mongoose';
import { AccountScopedRepository } from '../access/account-scoped.repository.js';
import type { AccessContext } from '../access/access-context.js';
import { DomainError } from '../common/errors/domain-error.js';
import { isDuplicateKey } from '../common/mongo/duplicate-key.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { DEFAULT_PREFERENCE, type EventType } from './domain/notification-events.js';
import {
  MAX_PREFERENCE_HISTORY,
  type PreferenceHistoryEntry,
  UNDO_WINDOW_MS,
} from './domain/unsubscribe.js';
import { NotificationPreferenceEntity } from './schemas/notification-preference.schema.js';

/** A preference the account changed, as stored. */
export interface NotificationPreferenceRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  eventType: string;
  channel: string;
  enabled: boolean;
  history?: PreferenceHistoryEntry[];
  createdAt?: Date;
  updatedAt?: Date;
}

/** Which link changed a preference, and when (BR-008-12). */
export interface LinkChange {
  readonly at: Date;
  readonly link: string;
}

export interface PreferenceWrite {
  readonly eventType: string;
  readonly channel: string;
  readonly enabled: boolean;
}

/** AR-37: a lost upsert race is retried this many times before the fault is raised. */
const UPSERT_ATTEMPTS = 3;

/**
 * One update, as a pipeline, so the value and its history change together with no read before
 * (a row not there yet is on, BR-008-04). The history (the newest MAX_PREFERENCE_HISTORY, AR-15):
 * - a change of the value is recorded, and a link keeps at most one "off" and one "on" entry: the
 *   new one replaces its older one;
 * - an off of what is already off is recorded as the latest entry too, so that an earlier link's
 *   undo no longer applies. It carries no link, so it gives none, and it is not written when the
 *   latest entry already says so for the same source (the same link's repeat keeps its own entry,
 *   with its own time);
 * - an on of what is already on records nothing.
 */
function setRecorded(enabled: boolean, entry: PreferenceHistoryEntry) {
  const { link, ...withoutLink } = entry;
  const history = { $ifNull: ['$history', []] };
  const changes = { $ne: [{ $ifNull: ['$enabled', DEFAULT_PREFERENCE.enabled] }, enabled] };
  const alreadySaid = {
    $let: {
      vars: { latest: { $last: '$history' } },
      in: {
        $and: [
          { $eq: ['$$latest.enabled', false] },
          { $eq: ['$$latest.source', entry.source] },
          { $in: [{ $ifNull: ['$$latest.link', null] }, [null, link ?? null]] },
        ],
      },
    },
  };
  const record = enabled ? changes : { $or: [changes, { $not: [alreadySaid] }] };
  const othersOfThisLink = {
    $filter: {
      input: history,
      cond: {
        $not: [{ $and: [{ $eq: ['$$this.link', link] }, { $eq: ['$$this.enabled', enabled] }] }],
      },
    },
  };
  const kept = link ? { $cond: [changes, othersOfThisLink, history] } : history;
  const added = { $cond: [changes, { $literal: entry }, { $literal: withoutLink }] };
  return [
    {
      $set: {
        history: {
          $cond: [
            record,
            { $slice: [{ $concatArrays: [kept, [added]] }, -MAX_PREFERENCE_HISTORY] },
            '$history',
          ],
        },
        enabled,
        createdAt: { $ifNull: ['$createdAt', entry.at] },
      },
    },
  ];
}

@Injectable()
export class NotificationPreferencesRepository extends AccountScopedRepository<NotificationPreferenceRecord> {
  constructor(
    @InjectModel(NotificationPreferenceEntity.name) model: Model<NotificationPreferenceEntity>,
  ) {
    super(model as unknown as Model<NotificationPreferenceRecord>);
  }

  /** BR-008-02: every preference the account changed (at most events x channels rows). */
  findAllOfAccount(ctx: AccessContext): Promise<NotificationPreferenceRecord[]> {
    return this.find(ctx, {}, { sort: { eventType: 1, channel: 1 } });
  }

  /**
   * Sets the given preferences, creating a row where none exists, idempotently, race-safe and
   * all-or-none (BR-008-02): the upserts of one request run in ONE transaction (ADR-006), so a failure
   * partway leaves none of them written. One upsert per (account, event type, channel) on the unique
   * index; the loser of a race on the same key is refused by the index (E11000), which ends its
   * transaction, and the whole transaction is run again (AR-37, never a 500). The callback uses the
   * session only and has no effect outside the database (it may be re-run by the driver).
   * `at` is the moment recorded in the history of each value that changes (BR-008-12).
   * `within` is the caller's work that must commit with them, after the upserts, on the same session;
   * it may run again too.
   */
  async upsertMany(
    ctx: AccessContext,
    writes: readonly PreferenceWrite[],
    at: Date,
    within?: (session: ClientSession) => Promise<void>,
  ): Promise<void> {
    if (ctx.readOnly) throw new DomainError('FORBIDDEN');
    if (writes.length === 0) return; // ADR-006: nothing to write, so no session
    await this.inTransaction(async (session) => {
      for (const write of writes) {
        await this.model.updateOne(
          this.ownedBy(ctx, {
            eventType: { $eq: write.eventType },
            channel: { $eq: write.channel },
          }),
          setRecorded(write.enabled, { enabled: write.enabled, at, source: 'PREFERENCES_PAGE' }),
          { upsert: true, session, updatePipeline: true },
        );
      }
      await within?.(session);
    });
  }

  /**
   * AR-12: the SYSTEM PATH of an unsubscribe link, and of nothing else (SPEC-008 BR-008-12). There is
   * no session: `accountId` is the one sealed in a token the server itself made, opened and checked
   * by UnsubscribeService. Never an id that came in a request.
   */
  findAllOfAccountByUnsubscribeLink(accountId: string): Promise<NotificationPreferenceRecord[]> {
    return this.findAcrossAccountsForJob({ userId: { $eq: accountId } });
  }

  /**
   * AR-12: the unsubscribe link's path (see findAllOfAccountByUnsubscribeLink). Turns the e-mail of
   * each event off, all or none, and records it (setRecorded), for an event already off too. It ends
   * nothing else: what is scheduled is left to the check made when it is sent (BR-008-38).
   */
  async turnOffByUnsubscribeLink(
    accountId: string,
    eventTypes: readonly EventType[],
    { at, link }: LinkChange,
  ): Promise<void> {
    await this.inTransaction(async (session) => {
      for (const eventType of eventTypes) {
        await this.model.updateOne(
          this.linkFilter(accountId, eventType),
          setRecorded(false, { enabled: false, at, source: 'ONE_CLICK', link }),
          { upsert: true, session, updatePipeline: true },
        );
      }
    });
  }

  /**
   * AR-12, BR-008-37: the unsubscribe link's path. Turns each event on again only while its LATEST
   * entry is this link turning it off and is less than UNDO_WINDOW_MS old: the condition is part of the write, so a
   * choice made meanwhile stands.
   */
  async restoreByUnsubscribeLink(
    accountId: string,
    eventTypes: readonly EventType[],
    { at, link }: LinkChange,
  ): Promise<void> {
    await this.inTransaction(async (session) => {
      for (const eventType of eventTypes) {
        await this.model.updateOne(
          {
            ...this.linkFilter(accountId, eventType),
            enabled: false,
            // SC-10: written here; `link` is the server's own, read out of a sealed token
            $expr: serverOperators({
              $let: {
                vars: { latest: { $last: '$history' } },
                in: {
                  $and: [
                    { $eq: ['$$latest.link', link] },
                    { $gt: ['$$latest.at', new Date(at.getTime() - UNDO_WINDOW_MS)] },
                  ],
                },
              },
            }),
          },
          setRecorded(true, { enabled: true, at, source: 'ONE_CLICK', link }),
          { session, updatePipeline: true },
        );
      }
    });
  }

  private linkFilter(accountId: string, eventType: EventType) {
    return {
      userId: { $eq: accountId },
      eventType: { $eq: eventType },
      channel: { $eq: DEFAULT_PREFERENCE.channel },
    };
  }

  /** ADR-006, AR-37: one transaction, run again when an upsert lost a race for the unique index. */
  private async inTransaction(work: (session: ClientSession) => Promise<void>): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.model.db.transaction(work);
        return;
      } catch (error) {
        if (!isDuplicateKey(error) || attempt >= UPSERT_ATTEMPTS) throw error;
      }
    }
  }

  /** SPEC-010 BR-010-08: every changed preference of the account, for the export. */
  findAllForExport(
    ctx: AccessContext,
    limit?: number,
  ): Promise<{ items: NotificationPreferenceRecord[]; total: number }> {
    return this.findPagedForExport(ctx, { eventType: 1, channel: 1 }, limit);
  }

  /**
   * AR-12 / AR-31 / SPEC-010 BR-010-15: JOB ONLY. Deletes every preference of one closed account;
   * idempotent. Never from a request.
   */
  purgeAccountByJob(accountId: string): Promise<number> {
    return this.deleteAllOfAccountByJob(accountId);
  }

  /**
   * AR-12: JOB ONLY. The preferences of ONE account a sender is about to notify (BR-008-06), read
   * by the account id the job took from the record it is delivering; never from a request.
   */
  findAllOfAccountByJob(accountId: string): Promise<NotificationPreferenceRecord[]> {
    return this.findAcrossAccountsForJob({ userId: { $eq: accountId } });
  }
}
