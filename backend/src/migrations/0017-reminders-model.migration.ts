// SPEC-007 (#7) BR-007-14, BR-007-16, BR-007-17, AR-15, AR-28 / AR-29: a reminder is tied to a date
// of a property (a round), with a lead time, and moves through a state.
//
//   reminders.auctionCode   the property number
//   reminders.roundLabel    which date of the property ("2º Leilão"); null = a fixed-time reminder
//   reminders.dateAt        that date as last synced; null with roundLabel
//   reminders.leadMinutes   minutes before the date; null with roundLabel
//   reminders.sendAt        dateAt - leadMinutes (= the legacy scheduledAt)
//   reminders.state         SCHEDULED | SENDING | SENT | FAILED | CANCELLED
//   reminders.sentAt        when a SENT one was sent (approximated by its last update)
//
// Existing data first (each reminder that has no `state` yet):
//   - state from the legacy status: PENDING -> SCHEDULED, SENT -> SENT, CANCELLED -> CANCELLED;
//   - the property number from the auction it references;
//   - the date it was for: the old code validated a reminder against the auction's start and
//     accepted any time before it, so the date is the EARLIEST round whose date is at or after the
//     reminder's time; its lead time is the whole minutes between the two (rounded down) and
//     sendAt is date - lead (a time the old code rounded to 15 minutes comes out exact);
//   - channel -> EMAIL: the delivery follows the user's preferences now (DL-007-05).
//
// A reminder whose date cannot be resolved (the auction's rounds were never collected, or the
// auction is gone) is NEVER cancelled or dropped: it stays what it was, a FIXED-TIME reminder with
// no roundLabel, dateAt or leadMinutes, sent at its own time (sendAt = scheduledAt). The same for
// the later one of two reminders of one user that would be identical (same property, round and lead
// time) once resolved: the unique index below would refuse the pair, so the older keeps its round
// and the later becomes fixed-time. Nothing is lost and the deploy never stops on a collision; the
// fixed-time one is outside the unique index (which asks for a roundLabel).
//
// Then the indexes, built after the backfill. AR-28: `status`, `scheduledAt` and `channel` stay and
// are written in sync by the new code, so the previous release (its scheduler and UI) still works
// after a rollback; a later contract step drops them.
//
// Idempotent (AR-29): only reminders without `state` are visited, and each write also requires
// `state` to be absent, so a re-run, a run that died halfway or a concurrent write changes nothing
// it should not. createIndexes with the same keys and options is a no-op. The collections are named
// here, not reached through the schemas (migration.ts), and the round rule is this file's own copy
// of reminders/domain/reminder-schedule.ts (a migration keeps doing what it did when it was written).
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import type { Migration } from './migration.js';

const REMINDERS = 'reminders';
const AUCTIONS = 'auctions';
const MINUTE_MS = 60_000;

export const REMINDER_INDEXES: readonly mongo.IndexDescription[] = [
  { key: { state: 1, sendAt: 1 } },
  { key: { auctionCode: 1, state: 1 } },
  {
    key: { userId: 1, auctionCode: 1, roundLabel: 1, leadMinutes: 1 },
    unique: true,
    partialFilterExpression: {
      state: 'SCHEDULED',
      status: 'PENDING', // AR-28: a row the previous release marked SENT or CANCELLED frees its place
      roundLabel: { $type: 'string' },
    },
  },
];

/** What the plan reads of a stored reminder. */
export interface StoredReminderRow {
  readonly _id: unknown;
  readonly userId: unknown;
  readonly status?: unknown;
  readonly scheduledAt?: unknown;
  readonly updatedAt?: unknown;
}

/** What the plan reads of the auction a reminder references. */
export interface StoredAuctionRow {
  readonly code?: unknown;
  readonly rounds?: unknown;
}

/** A reminder as the cursor reads it: the plan's row and the reference to its auction. */
interface StoredReminderDoc extends StoredReminderRow {
  readonly auction?: unknown;
}

export interface ReminderBackfillStep {
  readonly set: Record<string, unknown>;
  /** The unique key this reminder now holds as SCHEDULED; null when it holds none. */
  readonly takenKey: string | null;
  /** Its date could not be resolved: a fixed-time reminder. */
  readonly fixedTime: boolean;
  /** Its date resolved but the same reminder is already held: made fixed-time. */
  readonly duplicate: boolean;
}

const STATE_OF_STATUS: Readonly<Record<string, string>> = {
  PENDING: 'SCHEDULED',
  SENT: 'SENT',
  CANCELLED: 'CANCELLED',
};

interface DatedRound {
  label: string;
  date: Date;
}

function datedRounds(rounds: unknown): DatedRound[] {
  if (!Array.isArray(rounds)) return [];
  return rounds.flatMap((round: unknown) => {
    const { label, date } = (round ?? {}) as { label?: unknown; date?: unknown };
    return typeof label === 'string' && date instanceof Date ? [{ label, date }] : [];
  });
}

/**
 * The writes that give one reminder its new fields, or null when its status is not one it knows
 * (it is left as it is). `taken` holds the unique keys of the user's SCHEDULED reminders so far
 * (oldest first). Pure.
 */
export function planReminderBackfill(
  row: StoredReminderRow,
  auction: StoredAuctionRow | null,
  taken: ReadonlySet<string>,
): ReminderBackfillStep | null {
  const state = typeof row.status === 'string' ? STATE_OF_STATUS[row.status] : undefined;
  if (state === undefined || !(row.scheduledAt instanceof Date)) return null;
  const scheduledAt = row.scheduledAt;
  const set: Record<string, unknown> = { state, channel: 'EMAIL' };
  const code = typeof auction?.code === 'string' ? auction.code : undefined;
  if (code !== undefined) set['auctionCode'] = code;
  if (state === 'SENT') set['sentAt'] = row.updatedAt instanceof Date ? row.updatedAt : null;

  let earliest: DatedRound | null = null;
  for (const round of datedRounds(auction?.rounds)) {
    if (round.date.getTime() < scheduledAt.getTime()) continue;
    if (earliest === null || round.date.getTime() < earliest.date.getTime()) earliest = round;
  }

  const fixedTime = {
    ...set,
    roundLabel: null,
    dateAt: null,
    leadMinutes: null,
    sendAt: scheduledAt,
  };
  if (earliest === null || code === undefined) {
    return { set: fixedTime, takenKey: null, fixedTime: true, duplicate: false };
  }
  const leadMinutes = Math.floor((earliest.date.getTime() - scheduledAt.getTime()) / MINUTE_MS);
  const resolved = {
    ...set,
    roundLabel: earliest.label,
    dateAt: earliest.date,
    leadMinutes,
    sendAt: new Date(earliest.date.getTime() - leadMinutes * MINUTE_MS),
  };
  if (state !== 'SCHEDULED')
    return { set: resolved, takenKey: null, fixedTime: false, duplicate: false };
  const key = `${String(row.userId)}|${code}|${earliest.label}|${leadMinutes}`;
  if (taken.has(key)) return { set: fixedTime, takenKey: null, fixedTime: true, duplicate: true };
  return { set: resolved, takenKey: key, fixedTime: false, duplicate: false };
}

export interface ReminderBackfillCounts {
  reminders: number;
  resolved: number;
  fixedTime: number;
  duplicates: number;
  skipped: number;
}

export async function backfillReminders(db: mongo.Db): Promise<ReminderBackfillCounts> {
  const reminders = db.collection(REMINDERS);
  const auctions = db.collection(AUCTIONS);
  const counts: ReminderBackfillCounts = {
    reminders: 0,
    resolved: 0,
    fixedTime: 0,
    duplicates: 0,
    skipped: 0,
  };
  const auctionOf = new Map<string, StoredAuctionRow | null>();
  let currentUser: string | null = null;
  let taken = new Set<string>();

  const cursor = reminders
    .find<StoredReminderDoc>({ state: { $exists: false } })
    .sort({ userId: 1, createdAt: 1, _id: 1 })
    .allowDiskUse(true)
    .batchSize(500);
  for await (const row of cursor) {
    const userId = String(row.userId);
    if (userId !== currentUser) {
      currentUser = userId;
      // The user's SCHEDULED reminders that already hold a key (written with a state).
      const held = await reminders
        .find({
          userId: row.userId,
          state: 'SCHEDULED',
          status: 'PENDING', // the unique index's own filter
          roundLabel: { $type: 'string' },
        })
        .project({ auctionCode: 1, roundLabel: 1, leadMinutes: 1 })
        .toArray();
      taken = new Set(
        held.map(
          (r) =>
            `${userId}|${String(r['auctionCode'])}|${String(r['roundLabel'])}|${String(r['leadMinutes'])}`,
        ),
      );
    }
    const auctionKey = String(row.auction);
    if (!auctionOf.has(auctionKey)) {
      if (auctionOf.size >= 2000) auctionOf.clear(); // bounded memory
      auctionOf.set(
        auctionKey,
        row.auction
          ? await auctions.findOne<StoredAuctionRow>(
              { _id: row.auction as never },
              { projection: { code: 1, rounds: 1 } },
            )
          : null,
      );
    }
    const step = planReminderBackfill(row, auctionOf.get(auctionKey) ?? null, taken);
    if (step === null) {
      counts.skipped++;
      continue;
    }
    const result = await reminders.updateOne(
      // AR-28, AR-29: also the status and send time it read, so a write of the previous release
      // between the read and this write is not overwritten by a stale plan.
      {
        _id: row._id as never,
        state: { $exists: false },
        status: { $eq: (row.status ?? null) as never },
        scheduledAt: { $eq: (row.scheduledAt ?? null) as never },
      },
      { $set: step.set },
    );
    if (result.modifiedCount === 0) continue;
    counts.reminders++;
    if (step.takenKey !== null) taken.add(step.takenKey);
    if (step.fixedTime) counts.fixedTime++;
    else counts.resolved++;
    if (step.duplicate) counts.duplicates++;
  }
  return counts;
}

export async function createReminderIndexes(db: mongo.Db): Promise<string[]> {
  return db.collection(REMINDERS).createIndexes([...REMINDER_INDEXES]);
}

export const remindersModel: Migration = {
  id: '0017-reminders-model',
  description:
    'reminders: auctionCode, roundLabel, dateAt, leadMinutes, sendAt, state backfilled (unresolved dates stay fixed-time), indexes (SPEC-007)',
  async up(db) {
    const counts = await backfillReminders(db);
    const indexes = await createReminderIndexes(db);
    // Counts and index names only: no reminder, user or property reaches the log (SC-15).
    new Logger('Migrations').log(`0017-reminders-model ${JSON.stringify({ ...counts, indexes })}`);
  },
};
