// SPEC-007 (#7) BR-007-16, DL-007-10, AR-15, AR-28 / AR-29: a reminder being sent (state SENDING)
// holds its place in the unique index, so an identical one cannot be created while its delivery is
// in flight, and releasing the claim back to SCHEDULED can never collide. 0017 built the index over
// SCHEDULED only; this widens it to SCHEDULED and SENDING and retires the `DUPLICATE` cancel reason
// the collision fallback wrote (DL-007-10). Trade-off: an identical create or edit is also refused
// during the seconds a reminder is being sent.
//
// In this order:
//   1. Rows the new filter would hold in conflict (same user, property, round and lead time, state
//      SCHEDULED or SENDING, legacy status PENDING) are resolved the way 0017 resolves a collision:
//      one keeps its place (the SENDING one, else the oldest by createdAt, then _id), each other
//      becomes a FIXED-TIME reminder (no roundLabel, dateAt or leadMinutes), still sent at its own
//      time (sendAt and scheduledAt are kept). Nothing is cancelled or lost.
//   2. The unique index is replaced, build first, swap second (AR-15): same keys and name, new
//      partial filter, so the old one cannot be changed in place. The new index is built under a
//      temporary name beside it; if a conflict remains (a twin created or a row claimed by the
//      previous release since step 1) the build fails and the OLD index is still there, untouched,
//      and the deploy stops. Only once a temporary stands is the old index dropped, then the new
//      one built under its own name, and the temporary dropped last. `status: 'PENDING'` stays in
//      the filter (AR-28: a row the previous release marked SENT or CANCELLED frees its place); the
//      state condition is correct alone, for when the contract step drops `status`. A failed build
//      is raised naming the index only: its own message carries the keys of the conflicting
//      reminders (SC-15).
//   3. `cancelReason: 'DUPLICATE'` is unset on the rows that carry it, LAST: until the new index
//      stands the previous release can still write it (AR-28). The reason no longer exists; a
//      cancelled reminder without one is already what an account's closure leaves.
//
// Idempotent (AR-29): step 1 finds only conflicts and writes each row only while it still is what
// was read; step 2 leaves an index that already has the new filter alone (dropping a
// temporary left by a run that died); step 3 selects only rows still carrying the reason. A re-run changes
// nothing. If the run stops after step 1 or inside step 2, the next run continues: a temporary
// index left standing is reused as the guard (never dropped before the named index is built), so at
// every moment one of the old, the temporary and the new unique index exists. The collection is named here, not
// reached through the schema (migration.ts).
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

/**
 * Builds one index. A duplicate-key failure of the build carries the key values of a reminder (a
 * user and a property) in its message, so it is raised naming only the index (SC-15).
 */
async function buildIndex(
  reminders: mongo.Collection,
  index: mongo.IndexDescription,
): Promise<void> {
  try {
    await reminders.createIndexes([index]);
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (code !== 11000 && !/E11000|dup key/.test(String(message))) throw error;
    throw new Error(`E11000 building ${index.name}`);
  }
}

/**
 * The index as built beside the old one. MongoDB refuses a second index with the same keys AND the
 * same options under another name (it normalises equivalent spellings such as `$eq`), so the
 * temporary one asks for `roundLabel` above the empty string instead of "a string": the same rows
 * for every real round label (a label is never empty), and a different filter to the server.
 */
export function temporaryIndex(): mongo.IndexDescription {
  const filter = UNIQUE_REMINDER_INDEX.partialFilterExpression as Record<string, unknown>;
  return {
    ...UNIQUE_REMINDER_INDEX,
    name: `${UNIQUE_REMINDER_INDEX.name}_0018`,
    partialFilterExpression: { ...filter, roundLabel: { $gt: '' } },
  };
}

/**
 * Replaces the unique index when its filter is not the new one; true when it did. Build first, swap
 * second (AR-15): the new index is built under a temporary name beside the old one, so a conflict
 * that remains makes the build fail with the old index untouched; only once a temporary stands is
 * the old one dropped, then the index is built under its own name and the temporary dropped LAST.
 * A temporary left by a run that died is the guard of the next run: it is reused, never dropped
 * before the named index stands, so at every moment at least one of the three unique indexes
 * (old, temporary, new) exists.
 */
export async function replaceUniqueIndex(db: mongo.Db): Promise<boolean> {
  const reminders = db.collection(REMINDERS);
  const name = UNIQUE_REMINDER_INDEX.name as string;
  const temporary = `${name}_0018`;
  const present = await reminders.indexes();
  const existing = present.find((index) => index.name === name);
  const temporaryStands = present.some((index) => index.name === temporary);
  if (
    existing &&
    isDeepStrictEqual(
      existing['partialFilterExpression'],
      UNIQUE_REMINDER_INDEX.partialFilterExpression,
    )
  ) {
    if (temporaryStands) await reminders.dropIndex(temporary);
    return false;
  }
  if (!temporaryStands) await buildIndex(reminders, temporaryIndex());
  if (existing) await reminders.dropIndex(name);
  await buildIndex(reminders, UNIQUE_REMINDER_INDEX);
  await reminders.dropIndex(temporary);
  return true;
}

export const remindersUniqueSending: Migration = {
  id: '0018-reminders-unique-sending',
  description:
    'reminders: the unique index also holds SENDING, identical rows resolved to fixed-time, cancelReason DUPLICATE removed (SPEC-007 DL-007-10)',
  async up(db) {
    const conflicts = await resolveConflicts(db);
    const indexReplaced = await replaceUniqueIndex(db);
    // Last (AR-28): until the new index stands the previous release may still write the reason.
    const duplicateReasonsRemoved = await removeDuplicateReasons(db);
    const counts: UniqueSendingCounts = { duplicateReasonsRemoved, ...conflicts, indexReplaced };
    // Counts only: no reminder, user or property reaches the log (SC-15).
    new Logger('Migrations').log(`0018-reminders-unique-sending ${JSON.stringify(counts)}`);
  },
};
