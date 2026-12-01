import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { AnyBulkWriteOperation, Model, Types } from 'mongoose';
import { serverOperators } from '../../common/mongo/query-safety.js';
import { fromDecimal128OrNull, toDecimal128OrNull } from '../../common/money/decimal128.js';
import { fromStoredPhase, fromStoredRound, toStoredPhase } from '../auction.mapper.js';
import type {
  ListFields,
  ListRow,
  RowDiff,
  RowUpdate,
  StoredListState,
} from '../domain/list-diff.js';
import type { PhaseModality } from '../domain/modality.js';
import { roundBefore, roundOfList } from '../domain/rounds.js';
import { AuctionEntity, AuctionDocument, type StoredRound } from '../schemas/auction.schema.js';
import { activeAuctionFilter } from '../utils/auction-filters.js';

/** What `ListApplier` hands the repository for one chunk of rows. */
export interface ChunkWrites {
  /** The diffs of the chunk's rows, by code, as `diffListRow` answered. */
  diffs: ReadonlyMap<string, Exclude<RowDiff, { kind: 'skip' }>>;
  runId: Types.ObjectId;
  now: Date;
}

/**
 * The auctions the list apply reads and writes (AR-08: the only file of the apply that touches
 * the model). Every write is idempotent: applying the same chunk twice, even at once, ends in the
 * same state (BR-004-07).
 */
@Injectable()
export class ListApplierRepository {
  constructor(@InjectModel(AuctionEntity.name) private readonly model: Model<AuctionDocument>) {}

  /**
   * The stored state the diff needs, by code. A code not stored is absent from the map. `now`
   * judges stale rounds; `generatedOn` (the list's day) says which round its price is for.
   */
  async findStates(
    codes: readonly string[],
    now: Date,
    generatedOn: string,
  ): Promise<Map<string, StoredListState>> {
    const docs = await this.model
      .find({ code: serverOperators({ $in: [...codes] }) })
      .select(
        'code title address appraisalPrice detailsUrl propertyType available currentPhase phases detailsCollectedAt rounds',
      )
      .lean()
      .exec();
    return new Map(
      docs.map((doc) => {
        const phase = doc.currentPhase ? fromStoredPhase(doc.currentPhase) : null;
        const rounds = (doc.rounds ?? []).map(fromStoredRound);
        const listRound = roundOfList(rounds, generatedOn);
        const state: StoredListState = {
          title: doc.title ?? null,
          address: doc.address ?? {},
          appraisalPrice: fromDecimal128OrNull(doc.appraisalPrice),
          detailsUrl: doc.detailsUrl ?? null,
          propertyType: doc.propertyType ?? null,
          // A legacy document without the flag was available (the schema default).
          available: doc.available ?? true,
          modality: phase?.modality ?? null,
          minimumPrice: phase?.minimumPrice ?? null,
          listRound,
          previousRound: listRound === null ? null : roundBefore(rounds, listRound),
          phaseCount: doc.phases?.length ?? 0,
          detailsCollected: doc.detailsCollectedAt != null,
          detailsCollectedAt: doc.detailsCollectedAt ?? null,
          staleRounds: roundsAreStale(doc.rounds, now),
        };
        return [doc.code, state];
      }),
    );
  }

  /**
   * Writes one chunk, unordered. Every listed row is stamped with the run (`lastSeenRunId`,
   * `listSeenAt`), changed or not: that stamp, not a delete or a flag per row, is how absence is
   * read afterwards (BR-004-08). `updatedAt` moves only for a property that changed, so the
   * search order is not shuffled by a re-import.
   *
   * A write that fails throws (MongoBulkWriteError) and the apply stops before it marks anything
   * unavailable (BR-004-08); the writes that did land are harmless on the retry.
   */
  async applyChunk({ diffs, runId, now }: ChunkWrites): Promise<void> {
    const ops: AnyBulkWriteOperation<AuctionEntity>[] = [];
    const unchanged: string[] = [];
    const stamp = { lastSeenRunId: runId, listSeenAt: now };

    for (const [code, diff] of diffs) {
      if (diff.kind === 'unchanged') unchanged.push(code);
      else if (diff.kind === 'insert') ops.push(insertOp(diff.row, diff.modality, stamp, now));
      else ops.push(...updateOps(code, diff, stamp, runId, now));
    }
    if (unchanged.length > 0) {
      ops.push({
        updateMany: {
          filter: { code: serverOperators({ $in: unchanged }) },
          update: { $set: stamp },
          timestamps: false,
        },
      });
    }
    if (ops.length === 0) return;
    await this.model.bulkWrite(ops, { ordered: false });
  }

  /**
   * The next codes of available properties the run's list did not contain, after `afterCode`
   * (BR-004-08). Paged by code so a pass always advances.
   */
  async findUnseenAvailable(
    runId: Types.ObjectId,
    afterCode: string | null,
    limit: number,
  ): Promise<string[]> {
    const docs = await this.model
      .find({
        available: true,
        lastSeenRunId: serverOperators({ $ne: runId }),
        ...(afterCode === null ? {} : { code: serverOperators({ $gt: afterCode }) }),
      })
      .select('code')
      .sort({ code: 1 })
      .limit(limit)
      .lean()
      .exec();
    return docs.map((doc) => doc.code);
  }

  /** Marks these codes unavailable, unless the run saw them since (BR-004-08, BR-004-17: kept). */
  async markUnavailable(runId: Types.ObjectId, codes: readonly string[], now: Date): Promise<void> {
    if (codes.length === 0) return;
    await this.model
      .updateMany(
        {
          code: serverOperators({ $in: [...codes] }),
          available: true,
          lastSeenRunId: serverOperators({ $ne: runId }),
        },
        { $set: { available: false, updatedAt: now } },
        { timestamps: false },
      )
      .exec();
  }

  /** Available properties now: the catalogue a list is judged against (BR-004-08 guard). */
  countAvailable(): Promise<number> {
    return this.model.countDocuments({ available: true }).exec();
  }

  /** Available properties the run's list did not contain (what the sweep would hide). */
  countUnseenAvailable(runId: Types.ObjectId): Promise<number> {
    return this.model
      .countDocuments({ available: true, lastSeenRunId: serverOperators({ $ne: runId }) })
      .exec();
  }

  /** Properties the run changed (a list field, or returned): BR-004-27's "changed". */
  countChanged(runId: Types.ObjectId): Promise<number> {
    return this.model.countDocuments({ lastChangedRunId: runId }).exec();
  }

  /** BR-004-27: how many properties are active at `now` (BR-004-16). */
  countActive(now: Date): Promise<number> {
    return this.model.countDocuments(activeAuctionFilter(now)).exec();
  }
}

/** Rounds were collected, none is open-ended, and every date is at or before `now`. */
function roundsAreStale(rounds: StoredRound[] | null | undefined, now: Date): boolean {
  if (!rounds || rounds.length === 0) return false;
  return rounds.every((round) => round.date != null && round.date.getTime() <= now.getTime());
}

type Stamp = { lastSeenRunId: Types.ObjectId; listSeenAt: Date };

function insertOp(
  row: ListRow,
  modality: PhaseModality,
  stamp: Stamp,
  now: Date,
): AnyBulkWriteOperation<AuctionEntity> {
  const phase = toStoredPhase({ modality, minimumPrice: row.minimumPrice, phaseDates: [] });
  return {
    updateOne: {
      filter: { code: row.code },
      // $setOnInsert: two processes inserting the same new property end with one document.
      update: {
        $setOnInsert: {
          code: row.code,
          title: row.title,
          address: row.address,
          appraisalPrice: toDecimal128OrNull(row.appraisalPrice),
          phases: [phase],
          currentPhase: phase,
          detailsUrl: row.detailsUrl,
          propertyType: row.propertyType,
          available: true,
          fulfilled: false,
          createdAt: now,
          updatedAt: now,
          ...stamp,
        },
      },
      upsert: true,
      timestamps: false,
    },
  };
}

/**
 * The writes of one changed property, as separate operations so each guard protects only its own
 * write. The stamp and the list fields (op 1) have NO guard: a property the list contains is
 * always stamped as seen, so a skipped guarded write can never make it look absent (no false
 * BECAME_UNAVAILABLE). The guarded writes (the phase append, the price) are applied only to the
 * state they were computed from; a guard that matches nothing means someone else already did it
 * (a concurrent apply) or the state moved (the scraper), and the next list recomputes.
 *
 * What must hold together is ONE document update (BR-004-07, BR-004-09, AR-03): a bulk write is
 * unordered, so any subset of its operations may land. The modality transition (the new current
 * phase and the phase append) and the reset of the old modality's rounds (`rounds`,
 * `detailsCollectedAt`, `fulfilled`) are therefore one guarded `updateOne`: it either happened
 * whole or not at all, and a retry that sees the new modality finds the reset done. Were they two
 * operations, the transition could land alone, the retry would see a matching modality and
 * request no reset, and the new modality would keep the old one's rounds and `fulfilled: true`.
 */
function updateOps(
  code: string,
  diff: RowUpdate,
  stamp: Stamp,
  runId: Types.ObjectId,
  now: Date,
): AnyBulkWriteOperation<AuctionEntity>[] {
  const set: Record<string, unknown> = { ...stamp, ...fieldWrites(diff.fields) };
  let update: Record<string, unknown> | Record<string, unknown>[] = { $set: set };

  if (diff.changed) {
    set.updatedAt = now;
    set.lastChangedRunId = runId;
  }
  if (diff.returned) set.available = true;
  // BR-004-09, BR-004-19: collected again, first. No rounds is "not collected yet" (unknown,
  // active), so the old dates cannot keep it inactive; `fulfilled: false` queues the scraper.
  // A modality change carries this reset in its own atomic write below, never in this one.
  if (diff.refreshDetails && !diff.modalityChange) {
    set.detailsCollectedAt = null;
    set.fulfilled = false;
    // #197, BR-004-15, BR-005-22: the dates, the round label and the details of the earlier sale
    // are unknown again with the rounds ([] / null), or the page and the search would show them
    // as current. The drop and every reset are ONE update (a pipeline), so no partial failure
    // leaves a stale mirror the retry would not repair; it applies to the collection that was
    // read only (a collection written since is kept, the list's own stamp and fields are not).
    set.currentRoundLabel = null;
    update = refreshPipeline(set, diff.detailsCollectedAt);
  }
  const ops: AnyBulkWriteOperation<AuctionEntity>[] = [
    { updateOne: { filter: { code }, update, timestamps: false } },
  ];

  if (diff.modalityChange) {
    const phase = toStoredPhase({
      modality: diff.modalityChange.to,
      minimumPrice: diff.modalityChange.price,
      phaseDates: [],
    });
    ops.push({
      updateOne: {
        // Guarded by the modality that was read: a second process that read the same state finds
        // the phase already appended and matches nothing, so a phase is never appended twice. The
        // transition, the phase append, the stamp and the reset of the old rounds are this one
        // update (see above); the change marks go with them, so a transition that lands alone is
        // still counted as the change it is.
        filter: { code, 'currentPhase.modality': diff.modalityChange.from },
        update: [
          {
            $set: {
              ...Object.fromEntries(
                Object.entries({
                  ...stamp,
                  currentPhase: phase,
                  updatedAt: now,
                  lastChangedRunId: runId,
                  detailsCollectedAt: null,
                  fulfilled: false,
                  currentRoundLabel: null, // #197: the new phase's `phaseDates` is [] already
                  // BR-005-22: the earlier sale's details are unknown, in the search's fields too,
                  // and kept as the internal baseline the next collection diffs against.
                  paymentMethods: null,
                  expenseRules: null,
                  occupancy: null,
                }).map(([field, value]) => [field, { $literal: value }]),
              ),
              detailsBaseline: BASELINE,
              // The phase is appended to what is stored at write time (a pipeline, not a $push).
              phases: {
                $concatArrays: [
                  { $cond: [{ $isArray: '$phases' }, '$phases', []] },
                  [{ $literal: phase }],
                ],
              },
              rounds: '$$REMOVE',
            },
          },
        ],
        timestamps: false,
      },
    });
  } else if (diff.price) {
    const price = toDecimal128OrNull(diff.price.value);
    // The collected round the list is for takes the list's figure in the SAME update as the stored
    // list price (BR-004-07: a replay finds both or neither). Guarded by the round being there:
    // if it is not, nothing is written and the next list sees the difference again.
    const { round } = diff.price;
    const guard = round === undefined ? {} : { 'rounds.label': round };
    const override = round === undefined ? {} : { arrayFilters: [{ 'current.label': round }] };
    const write = (set: Record<string, unknown>) => ({
      $set: round === undefined ? set : { ...set, 'rounds.$[current].listPrice': price },
    });
    if (diff.phaseCount > 0) {
      // The last phase follows the list price, as the current one does (the scraper writes them
      // back together). Guarded by the phase count that was read: the scraper rewrites `phases`
      // wholesale, and an index into a list that changed shape would price the wrong phase.
      ops.push({
        updateOne: {
          filter: { code, ...guard, phases: serverOperators({ $size: diff.phaseCount }) },
          update: write({
            'currentPhase.minimumPrice': price,
            [`phases.${diff.phaseCount - 1}.minimumPrice`]: price,
          }),
          ...override,
          timestamps: false,
        },
      });
    }
    ops.push({
      updateOne: {
        // The phases are not what was read: only the current phase's price follows the list.
        filter: {
          code,
          ...guard,
          phases: serverOperators({ $not: serverOperators({ $size: diff.phaseCount }) }),
        },
        update: write({ 'currentPhase.minimumPrice': price }),
        ...override,
        timestamps: false,
      },
    });
  }
  return ops;
}

/**
 * What a refresh resets in the phase mirror: the dates, the payment methods and the expense rules
 * are `[]` again ("nothing known"; the frontend reads `[]` and absent alike). A phase the LIST
 * appends (`insertOp`) has `phaseDates: []` and no payment or expense fields at all.
 */
const MIRROR_RESET = {
  phaseDates: { $literal: [] },
  paymentMethods: { $literal: [] },
  expenseRules: { $literal: [] },
};
/**
 * What the refresh is about to clear, kept for the next collection's diff (BR-005-22): the values
 * come from the document itself, never from the request. A list is KNOWN when it is an array, a
 * collected `[]` ("Caixa published none") included, so the collection after a refresh can still
 * record STARTED_FINANCING against it. An existing baseline (an earlier refresh that was never
 * collected) is kept as the older, first one; with nothing known there is nothing to keep, and
 * only the known values are written, so a baseline never holds a `null`.
 */
const isKnownList = (field: string) => ({ $isArray: `$${field}` });
const isKnownOccupancy = { $ne: [{ $ifNull: ['$occupancy', null] }, null] };
const BASELINE = {
  $cond: [
    { $eq: [{ $type: '$detailsBaseline' }, 'object'] },
    '$detailsBaseline',
    {
      $cond: [
        { $or: [isKnownList('paymentMethods'), isKnownList('expenseRules'), isKnownOccupancy] },
        {
          paymentMethods: {
            $cond: [isKnownList('paymentMethods'), '$paymentMethods', '$$REMOVE'],
          },
          expenseRules: { $cond: [isKnownList('expenseRules'), '$expenseRules', '$$REMOVE'] },
          occupancy: { $cond: [isKnownOccupancy, '$occupancy', '$$REMOVE'] },
        },
        '$detailsBaseline',
      ],
    },
  ],
};
/** The fields a refresh sets apart from the list's own stamp and fields. */
const REFRESH_FIELDS = new Set(['detailsCollectedAt', 'fulfilled', 'currentRoundLabel']);

/**
 * SC-10: every value is server-built, and the values of `set` are wrapped in `$literal`, so
 * nothing is read as an expression or a field path. They must already be stored BSON types
 * (Decimal128, ObjectId, Date, string, plain object): a pipeline is not cast by Mongoose
 * (see `fieldWrites`).
 *
 * The list's stamp and fields are written unconditionally. The drop (`rounds`, the collection
 * date, `fulfilled`, the round label, the mirror in `currentPhase` and in the last of `phases`,
 * the earlier sale's payment methods, expense rules and occupancy) applies only while
 * `detailsCollectedAt` still holds `read`, the value the diff was made from: a collection that
 * landed since is not discarded (BR-004-19). `phases` and `currentPhase` are rebuilt from their
 * own current value, so a phase appended meanwhile is not missed, and a missing or malformed one
 * is left as it is, never turned into `{}` or an error that would stop the whole apply.
 * Photos, documents and their versions are not touched.
 */
export function refreshPipeline(
  set: Record<string, unknown>,
  read: Date | null,
): Record<string, unknown>[] {
  const same = { $eq: [{ $ifNull: ['$detailsCollectedAt', null] }, { $literal: read }] };
  const whenSame = (reset: unknown, field: string) => ({ $cond: [same, reset, `$${field}`] });
  const last = { $arrayElemAt: ['$phases', -1] };
  const phasesReset = {
    $cond: [
      { $isArray: '$phases' },
      {
        $cond: [
          { $gt: [{ $size: '$phases' }, 0] },
          {
            $concatArrays: [
              { $slice: ['$phases', { $subtract: [{ $size: '$phases' }, 1] }] },
              [
                {
                  $cond: [
                    { $eq: [{ $type: last }, 'object'] },
                    { $mergeObjects: [last, MIRROR_RESET] },
                    last,
                  ],
                },
              ],
            ],
          },
          '$phases',
        ],
      },
      '$phases',
    ],
  };
  const currentPhaseReset = {
    $cond: [
      { $eq: [{ $type: '$currentPhase' }, 'object'] },
      { $mergeObjects: ['$currentPhase', MIRROR_RESET] },
      '$currentPhase',
    ],
  };
  const stages: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(set)) {
    stages[field] = REFRESH_FIELDS.has(field)
      ? whenSame({ $literal: value }, field)
      : { $literal: value };
  }
  return [
    {
      $set: {
        ...stages,
        rounds: whenSame('$$REMOVE', 'rounds'),
        paymentMethods: whenSame({ $literal: null }, 'paymentMethods'),
        expenseRules: whenSame({ $literal: null }, 'expenseRules'),
        occupancy: whenSame({ $literal: null }, 'occupancy'),
        detailsBaseline: whenSame(BASELINE, 'detailsBaseline'),
        currentPhase: whenSame(currentPhaseReset, 'currentPhase'),
        phases: whenSame(phasesReset, 'phases'),
      },
    },
  ];
}

/**
 * The list fields of an update as stored (money as Decimal128, AR-17). A refresh writes them
 * through a pipeline, which Mongoose does not cast: every value here must already be the stored
 * BSON type (no date string, no number for money).
 */
function fieldWrites(fields: Partial<ListFields>): Record<string, unknown> {
  const writes: Record<string, unknown> = {};
  if (fields.title !== undefined) writes.title = fields.title;
  if (fields.address !== undefined) writes.address = fields.address;
  if (fields.appraisalPrice !== undefined) {
    writes.appraisalPrice = toDecimal128OrNull(fields.appraisalPrice);
  }
  if (fields.detailsUrl !== undefined) writes.detailsUrl = fields.detailsUrl;
  if (fields.propertyType !== undefined) writes.propertyType = fields.propertyType;
  return writes;
}
