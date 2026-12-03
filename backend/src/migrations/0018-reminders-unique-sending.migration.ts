// SPEC-007 (#7) BR-007-16, DL-007-10, AR-15, AR-28 / AR-29: a reminder being sent (state SENDING)
// holds its place in the unique index, so an identical one cannot be created while its delivery is
// in flight, and releasing the claim back to SCHEDULED can never collide. 0017 built the index over
// SCHEDULED only; this widens it to SCHEDULED and SENDING and retires the `DUPLICATE` cancel reason
// the collision fallback wrote (DL-007-10). Trade-off: an identical create or edit is also refused
// during the seconds a reminder is being sent.
//
// In this order:
//   1. `cancelReason: 'DUPLICATE'` is removed from the rows that carry it (the reason no longer
//      exists; a cancelled reminder without a reason is already what an account's closure leaves).
//   2. Rows the new filter would hold in conflict (same user, property, round and lead time, state
//      SCHEDULED or SENDING, legacy status PENDING) are resolved the way 0017 resolves a collision:
//      one keeps its place (the SENDING one, else the oldest by createdAt, then _id), each other
//      becomes a FIXED-TIME reminder (no roundLabel, dateAt or leadMinutes), still sent at its own
//      time (sendAt and scheduledAt are kept). Nothing is cancelled or lost.
//   3. The unique index is replaced: same keys and name, new partial filter, so it is dropped by
//      name and created again. `status: 'PENDING'` stays in the filter (AR-28: a row the previous
//      release marked SENT or CANCELLED frees its place); the state condition is correct alone, for
//      when the contract step drops `status`.
//
// Idempotent (AR-29): step 1 selects only rows still carrying the reason; step 2 finds only
// conflicts and writes each row only while it still is what was read; step 3 leaves an index that
// already has the new filter alone. A re-run changes nothing. Between the drop and the create the
// index is absent for a moment; a conflict created in that gap fails the create and the next run
// resolves it. The collection is named here, not reached through the schema (migration.ts).
import { isDeepStrictEqual } from 'node:util';
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import type { Migration } from './migration.js';

const REMINDERS = 'reminders';

export const UNIQUE_REMINDER_INDEX: mongo.IndexDescription = {
  key: { userId: 1, auctionCode: 1, roundLabel: 1, leadMinutes: 1 },
  name: 'userId_1_auctionCode_1_roundLabel_1_leadMinutes_1',
  unique: true,
  partialFilterExpression: {
    state: { $in: ['SCHEDULED', 'SENDING'] },
    status: 'PENDING', // AR-28: a row the previous release marked SENT or CANCELLED frees its place
    roundLabel: { $type: 'string' },
  },
};

/** What the plan reads of one reminder of a conflicting group. */
export interface ConflictMember {
  readonly _id: unknown;
  readonly state?: unknown;
  readonly createdAt?: unknown;
}

const time = (value: unknown) => (value instanceof Date ? value.getTime() : 0);

/**
 * Which members of a group of identical reminders lose their place: all but one. The one kept is a
 * SENDING one (its delivery is in flight), else the oldest by createdAt, then _id. Pure.
 */
export function planConflictGroup(members: readonly ConflictMember[]): ConflictMember[] {
  const ranked = [...members].sort(
    (a, b) =>
      Number(b.state === 'SENDING') - Number(a.state === 'SENDING') ||
      time(a.createdAt) - time(b.createdAt) ||
      String(a._id).localeCompare(String(b._id)),
  );
  return ranked.slice(1);
}

export interface UniqueSendingCounts {
  duplicateReasonsRemoved: number;
  conflictGroups: number;
  madeFixedTime: number;
  indexReplaced: boolean;
}

interface ConflictGroup {
  readonly _id: { roundLabel: string; leadMinutes: unknown };
  readonly members: Array<ConflictMember & { readonly leadMinutes?: unknown }>;
}

export async function removeDuplicateReasons(db: mongo.Db): Promise<number> {
  const result = await db
    .collection(REMINDERS)
    .updateMany({ cancelReason: 'DUPLICATE' }, { $unset: { cancelReason: '' } });
  return result.modifiedCount;
}

export async function resolveConflicts(
  db: mongo.Db,
): Promise<Pick<UniqueSendingCounts, 'conflictGroups' | 'madeFixedTime'>> {
  const reminders = db.collection(REMINDERS);
  const counts = { conflictGroups: 0, madeFixedTime: 0 };
  const groups = reminders.aggregate<ConflictGroup>(
    [
      {
        $match: {
          state: { $in: ['SCHEDULED', 'SENDING'] },
          status: 'PENDING', // the unique index's own filter
          roundLabel: { $type: 'string' },
        },
      },
      {
        $group: {
          _id: {
            userId: '$userId',
            auctionCode: '$auctionCode',
            roundLabel: '$roundLabel',
            leadMinutes: '$leadMinutes',
          },
          members: { $push: { _id: '$_id', state: '$state', createdAt: '$createdAt' } },
        },
      },
      { $match: { 'members.1': { $exists: true } } },
    ],
    { allowDiskUse: true },
  );
  for await (const group of groups) {
    counts.conflictGroups++;
    const key = group._id as unknown as Record<string, unknown>;
    for (const loser of planConflictGroup(group.members)) {
      const result = await reminders.updateOne(
        // AR-29: only while it still is what was read (a delivery or an edit in between wins).
        {
          _id: loser._id as never,
          state: loser.state as never,
          status: 'PENDING',
          userId: key['userId'] as never,
          auctionCode: key['auctionCode'] as never,
          roundLabel: key['roundLabel'] as never,
          leadMinutes: key['leadMinutes'] as never,
        },
        // As 0017: fixed-time, sent at its own time (sendAt and scheduledAt stay).
        { $set: { roundLabel: null, dateAt: null, leadMinutes: null } },
      );
      counts.madeFixedTime += result.modifiedCount;
    }
  }
  return counts;
}

/** Replaces the unique index when its filter is not the new one; true when it did. */
export async function replaceUniqueIndex(db: mongo.Db): Promise<boolean> {
  const reminders = db.collection(REMINDERS);
  const name = UNIQUE_REMINDER_INDEX.name as string;
  const existing = (await reminders.indexes()).find((index) => index.name === name);
  if (
    existing &&
    isDeepStrictEqual(
      existing['partialFilterExpression'],
      UNIQUE_REMINDER_INDEX.partialFilterExpression,
    )
  ) {
    return false;
  }
  if (existing) await reminders.dropIndex(name);
  await reminders.createIndexes([UNIQUE_REMINDER_INDEX]);
  return true;
}

export const remindersUniqueSending: Migration = {
  id: '0018-reminders-unique-sending',
  description:
    'reminders: the unique index also holds SENDING, identical rows resolved to fixed-time, cancelReason DUPLICATE removed (SPEC-007 DL-007-10)',
  async up(db) {
    const duplicateReasonsRemoved = await removeDuplicateReasons(db);
    const conflicts = await resolveConflicts(db);
    const indexReplaced = await replaceUniqueIndex(db);
    const counts: UniqueSendingCounts = { duplicateReasonsRemoved, ...conflicts, indexReplaced };
    // Counts only: no reminder, user or property reaches the log (SC-15).
    new Logger('Migrations').log(`0018-reminders-unique-sending ${JSON.stringify(counts)}`);
  },
};
