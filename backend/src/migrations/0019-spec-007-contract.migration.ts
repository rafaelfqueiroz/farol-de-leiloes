// SPEC-007 (#7) AR-28 CONTRACT step of the expand done by 0016, 0017 and 0018 (AR-15, AR-29): the
// reminders and the saved filters stop carrying the previous release's shape.
//
// Reminders, in this order:
//   1. Reconcile (AR-28: until now the previous release's last word won). A row that release wrote
//      after 0017 (a migrate window or a rollback) has no `state`: it gets the fields 0017 gives,
//      by 0017's own pure plan (state from the legacy status, auctionCode, the earliest dated round
//      at or after `scheduledAt`, leadMinutes, sendAt; a date that cannot be resolved stays a
//      FIXED-TIME reminder, never cancelled). A row with a `state` that disagrees with the legacy
//      `status` (the previous release's scheduler marked it SENT, its closure CANCELLED) takes the
//      state the status says, as the reads did (`stateOfStored`). A row whose `sendAt` is missing
//      or differs from the legacy `scheduledAt` (the previous release's PATCH moves only that) takes
//      the time: with its round, the lead time that lands on it (whole minutes, rounded down, as
//      0017) and `sendAt = dateAt - leadMinutes`; a time after the round's date or beyond the
//      longest lead time makes it fixed-time at that time. Each write is conditional on everything
//      it was planned from. A write the unique index refuses (an identical reminder holds the place)
//      makes the row fixed-time, as 0017 and 0018 do: nothing is cancelled or lost, the deploy never
//      stops on a collision.
//   2. The unique index loses `status: 'PENDING'` from its filter, build first (index-swap.ts, the
//      way 0018 swapped it): the temporary asks for `roundLabel` above the empty string, so it
//      differs from both the old and the new filter. The state condition alone is correct now.
//   3. `status`, `scheduledAt` and `channel` are unset on every row that has a `state`, AFTER the new
//      index stands (a row without `status` is outside the old index's filter). A row with no state
//      and a status the plan does not know is left as it is, legacy fields included, and counted.
//      So is a SENDING row: it may be the running release's own send in flight, whose settle needs
//      `status: PENDING` (else it is re-claimed after its lease and mailed twice, AR-15); the new
//      code ignores the fields it keeps.
//   4. The legacy `{ scheduledAt: 1, status: 1 }` index (the previous release's due query) and the
//      `{ scheduledAt: 1 }` one (the field's own) are dropped.
//
// Saved filters: every filter has `nameKey` and `slot` (0016's own backfill, run again for a row the
// previous release wrote since, AR-29), checked by a count that stops the deploy if any is still
// without; then the exact-name unique `{ userId: 1, name: 1 }` index 0016 kept for that release
// is dropped (the `{ userId, nameKey }` one refuses every duplicate it refused).
//
// Order of the run (AR-28, DV-34): the saved filters' backfill and check, then reminders steps 1 to
// 4, then the exact-name index. The stop by design (a filter still incomplete) and a failed index
// build (step 2) both come before anything the previous release cannot read past, so either leaves
// it running on data it still reads.
//
// Deploy order (AR-28): only after the frontend that sends and reads the new shapes only (#270) is
// live; a rollback past this release needs the restore path (docs/runbooks/deploy-and-rollback.md),
// and the deploy job refuses its automatic one (`contract: true`, DV-33).
//
// Idempotent (AR-29): step 1 visits only rows that still carry a legacy field and writes only a
// change; step 2 leaves an index that has the new filter alone; steps 3 and 4 select what is still
// there. A re-run changes nothing. Counts and index names only in the log (SC-15). The collections
// are named here, not reached through the schemas (migration.ts).
//
// Never re-run once the new release has started (AR-29): the runner records 0019 as applied, so a
// normal deploy never does. A SENDING row left with its legacy fields and later settled by the new
// release reads `state: SENT, status: PENDING`, which a re-run would reconcile back to SCHEDULED.
//
// It keeps its own duplicate-key check rather than common/mongo/duplicate-key.ts: a migration
// stands alone and imports no application code (migration.ts).
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import type { Migration } from './migration.js';
import { backfillSavedFilterNames } from './0016-saved-filter-names.migration.js';
import { planReminderBackfill, type StoredAuctionRow } from './0017-reminders-model.migration.js';
import { dropIndexIfPresent, replaceIndexBuildFirst, type NamedIndex } from './index-swap.js';

const REMINDERS = 'reminders';
const AUCTIONS = 'auctions';
const SAVED_FILTERS = 'savedfilters';
const MINUTE_MS = 60_000;
/** BR-007-15: the longest lead time, 366 days, in minutes (this file's own copy). */
const MAX_LEAD_MINUTES = 366 * 1440;

/** The reminders' unique index after the contract: SCHEDULED or SENDING, with a round (BR-007-16). */
export const CONTRACTED_UNIQUE_REMINDER_INDEX: NamedIndex = {
  key: { userId: 1, auctionCode: 1, roundLabel: 1, leadMinutes: 1 },
  name: 'userId_1_auctionCode_1_roundLabel_1_leadMinutes_1',
  unique: true,
  partialFilterExpression: {
    state: { $in: ['SCHEDULED', 'SENDING'] },
    roundLabel: { $type: 'string' },
  },
};

/**
 * Built beside the old one first. The same rows for every real round label (a label is never
 * empty), a filter the server sees as different from both the old and the new one.
 */
export const TEMPORARY_UNIQUE_REMINDER_INDEX: NamedIndex = {
  ...CONTRACTED_UNIQUE_REMINDER_INDEX,
  name: `${CONTRACTED_UNIQUE_REMINDER_INDEX.name}_0019`,
  partialFilterExpression: {
    state: { $in: ['SCHEDULED', 'SENDING'] },
    roundLabel: { $gt: '' },
  },
};

/** The indexes of the previous release's reads, dropped. */
export const LEGACY_REMINDER_INDEXES = ['scheduledAt_1_status_1', 'scheduledAt_1'] as const;
export const LEGACY_SAVED_FILTER_INDEX = 'userId_1_name_1';

/** The previous release's fields, unset. */
export const LEGACY_REMINDER_FIELDS = ['status', 'scheduledAt', 'channel'] as const;

/** What the plan reads of a stored reminder. */
export interface ReminderRow {
  readonly _id: unknown;
  readonly userId?: unknown;
  readonly auction?: unknown;
  readonly state?: unknown;
  readonly status?: unknown;
  readonly scheduledAt?: unknown;
  readonly sendAt?: unknown;
  readonly roundLabel?: unknown;
  readonly dateAt?: unknown;
  readonly leadMinutes?: unknown;
  readonly sentAt?: unknown;
  readonly updatedAt?: unknown;
}

export type ReconcilePlan =
  /** Nothing to change: the new fields already say what the legacy ones say. */
  | { readonly kind: 'NONE' }
  /** No state and no legacy status the plan knows: left as it is, legacy fields kept. */
  | { readonly kind: 'UNRESOLVED' }
  | {
      /** BACKFILL: a row with no state (0017's plan); RECONCILE: a state that disagreed. */
      readonly kind: 'BACKFILL' | 'RECONCILE';
      readonly set: Readonly<Record<string, unknown>>;
      /** What is written instead when the unique index refuses `set`; null when it cannot. */
      readonly fixedTime: Readonly<Record<string, unknown>> | null;
      readonly stateFromStatus: boolean;
      readonly sendAtFromScheduledAt: boolean;
    };

const STATE_OF_STATUS: Readonly<Record<string, string>> = {
  PENDING: 'SCHEDULED',
  SENT: 'SENT',
  CANCELLED: 'CANCELLED',
};
const STATUS_OF_STATE: Readonly<Record<string, string>> = {
  SCHEDULED: 'PENDING',
  SENDING: 'PENDING',
  SENT: 'SENT',
  FAILED: 'CANCELLED',
  CANCELLED: 'CANCELLED',
};
/** The states the unique index holds (BR-007-16). */
const HELD = new Set(['SCHEDULED', 'SENDING']);

const isDate = (value: unknown): value is Date => value instanceof Date;
const NO_ROUND = { roundLabel: null, dateAt: null, leadMinutes: null } as const;

/** The fallback of a write that would hold a place in the unique index: fixed-time at `sendAt`. */
function fixedTimeOf(
  set: Record<string, unknown>,
  row: ReminderRow,
  sendAt: unknown,
): Record<string, unknown> | null {
  const state = 'state' in set ? set['state'] : row.state;
  const roundLabel = 'roundLabel' in set ? set['roundLabel'] : row.roundLabel;
  if (!HELD.has(String(state)) || typeof roundLabel !== 'string') return null;
  return { ...set, ...NO_ROUND, sendAt };
}

/**
 * What one reminder needs so that the new fields say what the reads showed (the legacy word wins,
 * AR-28). `auction` is the referenced auction, read only for a row without a state. Pure.
 */
export function planReconcile(row: ReminderRow, auction: StoredAuctionRow | null): ReconcilePlan {
  if (row.state === undefined || row.state === null) {
    const step = planReminderBackfill(
      { _id: row._id, userId: row.userId, ...legacyOf(row) },
      auction,
      new Set(), // the unique index decides: a refused write falls back to fixed-time
    );
    if (step === null) return { kind: 'UNRESOLVED' };
    // `channel` is not written: step 3 unsets it.
    const set = Object.fromEntries(
      Object.entries(step.set).filter(([field]) => field !== 'channel'),
    );
    return {
      kind: 'BACKFILL',
      set,
      fixedTime: step.fixedTime ? null : fixedTimeOf(set, row, row.scheduledAt),
      stateFromStatus: true,
      sendAtFromScheduledAt: true,
    };
  }

  const set: Record<string, unknown> = {};
  const status = typeof row.status === 'string' ? row.status : undefined;
  const fromStatus = status === undefined ? undefined : STATE_OF_STATUS[status];
  const stateFromStatus = fromStatus !== undefined && STATUS_OF_STATE[String(row.state)] !== status;
  if (stateFromStatus) {
    set['state'] = fromStatus;
    // As 0017: a SENT one's sending time is approximated by its last update.
    if (fromStatus === 'SENT' && !isDate(row.sentAt)) {
      set['sentAt'] = isDate(row.updatedAt) ? row.updatedAt : null;
    }
  }

  let sendAtFromScheduledAt = false;
  const scheduledAt = row.scheduledAt;
  if (
    isDate(scheduledAt) &&
    !(isDate(row.sendAt) && row.sendAt.getTime() === scheduledAt.getTime())
  ) {
    if (typeof row.roundLabel === 'string' && isDate(row.dateAt)) {
      const lead = Math.floor((row.dateAt.getTime() - scheduledAt.getTime()) / MINUTE_MS);
      if (lead >= 0 && lead <= MAX_LEAD_MINUTES) {
        const sendAt = new Date(row.dateAt.getTime() - lead * MINUTE_MS);
        if (row.leadMinutes !== lead) set['leadMinutes'] = lead;
        if (!(isDate(row.sendAt) && row.sendAt.getTime() === sendAt.getTime())) {
          set['sendAt'] = sendAt;
        }
      } else {
        // The time is after the round's date or too far before it: no lead time lands on it.
        Object.assign(set, NO_ROUND, { sendAt: scheduledAt });
      }
    } else {
      set['sendAt'] = scheduledAt;
    }
    sendAtFromScheduledAt = 'sendAt' in set || 'leadMinutes' in set;
  }

  if (Object.keys(set).length === 0) return { kind: 'NONE' };
  const sendAt = 'sendAt' in set ? set['sendAt'] : isDate(scheduledAt) ? scheduledAt : row.sendAt;
  return {
    kind: 'RECONCILE',
    set,
    fixedTime: fixedTimeOf(set, row, sendAt),
    stateFromStatus,
    sendAtFromScheduledAt,
  };
}

function legacyOf(row: ReminderRow) {
  return { status: row.status, scheduledAt: row.scheduledAt, updatedAt: row.updatedAt };
}

/**
 * The condition of a reconcile write: the row is still exactly what the plan read (AR-29), so a
 * write in between (a delivery, an edit, the previous release) is never overwritten. Pure.
 */
export function unchangedSince(row: ReminderRow): Record<string, unknown> {
  const same = (value: unknown) => ({ $eq: value ?? null });
  return {
    _id: row._id,
    // AR-29: a missing and a stored null state are both "no state"; `$eq: null` matches either
    // (`$exists: false` would miss the null the plan was made from).
    state: { $eq: row.state ?? null },
    status: same(row.status),
    scheduledAt: same(row.scheduledAt),
    sendAt: same(row.sendAt),
    roundLabel: same(row.roundLabel),
    dateAt: same(row.dateAt),
    leadMinutes: same(row.leadMinutes),
  };
}

export interface ReminderContractCounts {
  backfilled: number;
  stateFromStatus: number;
  sendAtFromScheduledAt: number;
  madeFixedTime: number;
  unresolved: number;
  indexReplaced: boolean;
  legacyFieldsRemoved: number;
  legacyIndexesDropped: number;
}

const isDuplicateKey = (error: unknown) => (error as { code?: unknown } | null)?.code === 11000;

export async function reconcileReminders(
  db: mongo.Db,
): Promise<
  Pick<
    ReminderContractCounts,
    'backfilled' | 'stateFromStatus' | 'sendAtFromScheduledAt' | 'madeFixedTime' | 'unresolved'
  >
> {
  const reminders = db.collection(REMINDERS);
  const auctions = db.collection(AUCTIONS);
  const counts = {
    backfilled: 0,
    stateFromStatus: 0,
    sendAtFromScheduledAt: 0,
    madeFixedTime: 0,
    unresolved: 0,
  };
  const auctionOf = new Map<string, StoredAuctionRow | null>();
  const cursor = reminders
    .find<ReminderRow>({
      $or: [
        { state: { $exists: false } },
        ...LEGACY_REMINDER_FIELDS.map((field) => ({ [field]: { $exists: true } })),
      ],
    })
    // Oldest first: of two identical reminders, the older one keeps its place (as 0017).
    .sort({ createdAt: 1, _id: 1 })
    .allowDiskUse(true)
    .batchSize(500);
  for await (const row of cursor) {
    let auction: StoredAuctionRow | null = null;
    if (row.state === undefined || row.state === null) {
      const key = String(row.auction);
      if (!auctionOf.has(key)) {
        if (auctionOf.size >= 2000) auctionOf.clear(); // bounded memory
        auctionOf.set(
          key,
          row.auction
            ? await auctions.findOne<StoredAuctionRow>(
                { _id: row.auction as never },
                { projection: { code: 1, rounds: 1 } },
              )
            : null,
        );
      }
      auction = auctionOf.get(key) ?? null;
    }
    const plan = planReconcile(row, auction);
    if (plan.kind === 'UNRESOLVED') counts.unresolved++;
    if (plan.kind === 'NONE' || plan.kind === 'UNRESOLVED') continue;

    let written = plan.set;
    let modified: number;
    try {
      modified = (await reminders.updateOne(unchangedSince(row), { $set: plan.set })).modifiedCount;
    } catch (error) {
      // An identical reminder holds the place: this one becomes fixed-time (never cancelled).
      if (!isDuplicateKey(error) || plan.fixedTime === null) throw sanitized(error);
      written = plan.fixedTime;
      modified = (await reminders.updateOne(unchangedSince(row), { $set: plan.fixedTime }))
        .modifiedCount;
    }
    if (modified === 0) continue;
    if (plan.kind === 'BACKFILL') counts.backfilled++;
    else {
      if (plan.stateFromStatus) counts.stateFromStatus++;
      if (plan.sendAtFromScheduledAt) counts.sendAtFromScheduledAt++;
    }
    if (written['roundLabel'] === null && row.roundLabel !== null) counts.madeFixedTime++;
  }
  return counts;
}

/** SC-15: a duplicate-key message quotes the key values (a user, a property); only the code leaves. */
function sanitized(error: unknown): unknown {
  return isDuplicateKey(error) ? new Error('E11000 reconciling a reminder') : error;
}

/**
 * Step 3. Every row that has a state (a null one is none), except a live claim: a SENDING row may be
 * the running previous release's own send, and its settle is conditional on `status: PENDING`;
 * without it the settle matches nothing, the row stays SENDING and is claimed again after its lease
 * and mailed twice (AR-15, AR-28). Such a row keeps its legacy fields, which the new code ignores.
 */
export async function removeLegacyReminderFields(db: mongo.Db): Promise<number> {
  const result = await db.collection(REMINDERS).updateMany(
    {
      state: { $exists: true, $nin: [null, 'SENDING'] },
      $or: LEGACY_REMINDER_FIELDS.map((field) => ({ [field]: { $exists: true } })),
    },
    { $unset: Object.fromEntries(LEGACY_REMINDER_FIELDS.map((field) => [field, ''])) },
  );
  return result.modifiedCount;
}

export async function contractReminders(db: mongo.Db): Promise<ReminderContractCounts> {
  const reminders = db.collection(REMINDERS);
  const reconciled = await reconcileReminders(db);
  const indexReplaced = await replaceIndexBuildFirst(
    reminders,
    CONTRACTED_UNIQUE_REMINDER_INDEX,
    TEMPORARY_UNIQUE_REMINDER_INDEX,
  );
  // After the index (AR-15): a row without `status` is outside the old index's filter.
  const legacyFieldsRemoved = await removeLegacyReminderFields(db);
  let legacyIndexesDropped = 0;
  for (const name of LEGACY_REMINDER_INDEXES) {
    if (await dropIndexIfPresent(reminders, name)) legacyIndexesDropped++;
  }
  return { ...reconciled, indexReplaced, legacyFieldsRemoved, legacyIndexesDropped };
}

export interface SavedFilterContractCounts {
  backfilledFilters: number;
  renamed: number;
  exactNameIndexDropped: boolean;
}

/** Thrown when a filter still lacks its key or place after the backfill: the deploy stops. */
export class SavedFiltersIncompleteError extends Error {
  constructor(readonly count: number) {
    super(`0019: ${count} saved filters still without nameKey or slot`); // a count only (SC-15)
    this.name = 'SavedFiltersIncompleteError';
  }
}

/**
 * 0016's own backfill (AR-29: idempotent), for a filter the previous release wrote since, then the
 * count that stops the deploy if a filter is still without its key or place. Nothing here is
 * beyond what the previous release reads, so `up` runs it first (AR-28, DV-34).
 */
export async function prepareSavedFilters(
  db: mongo.Db,
): Promise<Omit<SavedFilterContractCounts, 'exactNameIndexDropped'>> {
  const backfill = await backfillSavedFilterNames(db);
  const missing = await db.collection(SAVED_FILTERS).countDocuments({
    $or: [{ nameKey: { $exists: false } }, { slot: { $exists: false } }],
  });
  if (missing > 0) throw new SavedFiltersIncompleteError(missing);
  return { backfilledFilters: backfill.filters, renamed: backfill.renamed };
}

/** The exact-name unique index 0016 kept for the previous release; true when it was dropped. */
export function dropExactNameIndex(db: mongo.Db): Promise<boolean> {
  return dropIndexIfPresent(db.collection(SAVED_FILTERS), LEGACY_SAVED_FILTER_INDEX);
}

export const spec007Contract: Migration = {
  id: '0019-spec-007-contract',
  // AR-28, DV-33 (#280): the previous release cannot run on the contracted data, so the deploy job
  // never rolls back automatically past the release that applied this.
  contract: true,
  description:
    'reminders: state/sendAt reconciled from the legacy fields, status/scheduledAt/channel and their indexes dropped, unique index without status; saved filters: exact-name index dropped (SPEC-007, AR-28 contract)',
  async up(db) {
    // AR-28, DV-34: what can stop the deploy by design runs before anything the previous release
    // cannot read past, so such a stop leaves it running on data it still reads. The saved
    // filters' check comes first; the reminders' reconcile and index swap come before their unset
    // (contractReminders); the exact-name index is dropped last.
    const prepared = await prepareSavedFilters(db);
    const reminders = await contractReminders(db);
    const savedFilters = { ...prepared, exactNameIndexDropped: await dropExactNameIndex(db) };
    // Counts only: no reminder, filter, user or property reaches the log (SC-15).
    new Logger('Migrations').log(
      `0019-spec-007-contract ${JSON.stringify({ reminders, savedFilters })}`,
    );
  },
};
