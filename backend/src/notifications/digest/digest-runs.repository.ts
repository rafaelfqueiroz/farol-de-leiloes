// AR-08: the only file that touches the digest run model: the job's own record of its runs
// (SPEC-008, AR-03), and the one note that the switch was seen off. One run a Brasília day and kind,
// held by the unique index.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import { isDuplicateKey } from '../../common/mongo/duplicate-key.js';
import { serverOperators } from '../../common/mongo/query-safety.js';
import {
  DIGEST_OFF_DAY,
  DigestRunEntity,
  type DigestRunKind,
  type DigestRunOutcome,
} from './schemas/digest-run.schema.js';

export interface DigestRunRecord {
  id: string;
  day: string;
  kind: DigestRunKind;
  importRunId: string | null;
  dataDate: string | null;
  upTo: Date;
  finishedAt: Date | null;
  lastAccountId: string | null;
  paged: boolean;
  resumeAt: Date | null;
  counts: Record<string, number>;
}

export interface NewDigestRun {
  day: string;
  kind: DigestRunKind;
  upTo: Date;
  importRunId: string | null;
  dataDate: string | null;
  startedAt: Date;
}

type Row = Omit<DigestRunRecord, 'id' | 'importRunId' | 'counts'> & {
  _id: Types.ObjectId;
  importRunId: Types.ObjectId | null;
  counts?: Record<string, number>;
};

const toRecord = (row: Row): DigestRunRecord => ({
  id: row._id.toString(),
  day: row.day,
  kind: row.kind,
  importRunId: row.importRunId?.toString() ?? null,
  dataDate: row.dataDate,
  upTo: row.upTo,
  finishedAt: row.finishedAt,
  lastAccountId: row.lastAccountId,
  paged: row.paged,
  resumeAt: row.resumeAt,
  counts: row.counts ?? {},
});

@Injectable()
export class DigestRunsRepository {
  constructor(@InjectModel(DigestRunEntity.name) private readonly model: Model<DigestRunEntity>) {}

  private async first(
    filter: Record<string, unknown>,
    sort: Record<string, 1 | -1> = {},
  ): Promise<DigestRunRecord | null> {
    const row = await this.model.findOne(filter).sort(sort).lean<Row>().exec();
    return row ? toRecord(row) : null;
  }

  find(day: string, kind: DigestRunKind): Promise<DigestRunRecord | null> {
    return this.first({ day, kind });
  }

  /** Opens the run of a day and kind; the one already there when another caller opened it. */
  async open(run: NewDigestRun): Promise<DigestRunRecord> {
    try {
      const [created] = await this.model.create([run]);
      if (!created) throw new Error('MongoDB created no document');
      return toRecord(created.toObject({ flattenMaps: true }) as unknown as Row);
    } catch (error) {
      const found = isDuplicateKey(error) ? await this.find(run.day, run.kind) : null;
      if (!found) throw error;
      return found;
    }
  }

  /**
   * The end of the newest window a FINISHED run covered; null before the first. A run ended
   * INCOMPLETE covered none.
   */
  async findCoveredUpTo(): Promise<Date | null> {
    const run = await this.first(
      {
        finishedAt: serverOperators({ $ne: null }),
        outcome: serverOperators({ $ne: 'INCOMPLETE' }),
      },
      { upTo: -1 },
    );
    return run?.upTo ?? null;
  }

  /** The latest first run, finished or not. */
  findLatestPrime(): Promise<DigestRunRecord | null> {
    return this.first({ kind: 'PRIME' }, { upTo: -1 });
  }

  /** The latest instant the switch was seen off, or null. */
  async findOffSeenAt(): Promise<Date | null> {
    return (await this.first({ day: DIGEST_OFF_DAY, kind: 'OFF' }))?.upTo ?? null;
  }

  /**
   * Notes the switch was seen off at `at`: one note in all, holding the latest instant. The same
   * bulk write clears the cursor of the runs left unfinished, the one account id a run holds:
   * switching on again starts fresh, so none of them goes on from it.
   */
  async markOff(at: Date): Promise<void> {
    await this.model.bulkWrite([
      {
        updateOne: {
          filter: { day: DIGEST_OFF_DAY, kind: 'OFF' },
          update: { $max: { upTo: at }, $setOnInsert: { startedAt: at } },
          upsert: true,
          timestamps: false,
          setDefaultsOnInsert: false,
        },
      },
      {
        updateMany: {
          filter: { finishedAt: null, lastAccountId: serverOperators({ $ne: null }) },
          update: { $set: { lastAccountId: null } },
        },
      },
    ]);
  }

  /**
   * A first run started at `at`. There is one a day and kind, so a day's second first run starts
   * over on the same record, which only one older than `offSeenAt` may be; otherwise the one there
   * is answered (another caller opened it).
   */
  async openPrime(day: string, at: Date, offSeenAt: Date | null): Promise<DigestRunRecord> {
    try {
      const row = await this.model
        .findOneAndUpdate(
          { day, kind: 'PRIME', upTo: serverOperators({ $lt: offSeenAt ?? new Date(0) }) },
          {
            $set: {
              upTo: at,
              startedAt: at,
              finishedAt: null,
              importRunId: null,
              dataDate: null,
              lastAccountId: null,
              paged: false,
              resumeAt: null,
              counts: {},
              outcome: null,
            },
          },
          { upsert: true, returnDocument: 'after' },
        )
        .lean<Row>()
        .exec();
      if (!row) throw new Error('MongoDB created no document');
      return toRecord(row);
    } catch (error) {
      const found = isDuplicateKey(error) ? await this.find(day, 'PRIME') : null;
      if (!found) throw error;
      return found;
    }
  }

  /** Ends the runs left unfinished from before a first run that started at `before`. */
  async supersede(before: Date): Promise<void> {
    await this.model.updateMany(
      {
        kind: serverOperators({ $in: ['PRIME' as const, 'SEND' as const] }),
        finishedAt: null,
        upTo: serverOperators({ $lt: before }),
      },
      { $set: { finishedAt: before, outcome: 'SUPERSEDED', lastAccountId: null } },
    );
  }

  /**
   * AR-03: ends as INCOMPLETE the SEND runs of days before `day` left unfinished, clearing the
   * cursor, and answers those this call ended. One whose window closed at or before `offSeenAt` is
   * left to the first run that supersedes it.
   */
  async endIncompleteBefore(
    day: string,
    offSeenAt: Date | null,
    at: Date,
  ): Promise<DigestRunRecord[]> {
    const ended: DigestRunRecord[] = [];
    for (;;) {
      const row = await this.model
        .findOneAndUpdate(
          {
            kind: 'SEND',
            day: serverOperators({ $lt: day }),
            finishedAt: null,
            upTo: serverOperators({ $gt: offSeenAt ?? new Date(0) }),
          },
          { $set: { finishedAt: at, outcome: 'INCOMPLETE', lastAccountId: null } },
          { returnDocument: 'after' },
        )
        .lean<Row>()
        .exec();
      if (!row) return ended;
      ended.push(toRecord(row));
    }
  }

  /**
   * Counts one account's result and, when paging, moves the cursor past it. A run that has ended
   * takes neither, so no account id is left on it (SC-27).
   */
  async record(id: string, result: string | null, lastAccountId?: string): Promise<void> {
    if (result === null && lastAccountId === undefined) return;
    await this.model.updateOne(
      { _id: { $eq: id }, finishedAt: null },
      {
        ...(lastAccountId === undefined ? {} : { $set: { lastAccountId } }),
        ...(result === null ? {} : { $inc: { [`counts.${result}`]: 1 } }),
      },
    );
  }

  async markPaged(id: string): Promise<void> {
    await this.model.updateOne(
      { _id: { $eq: id } },
      { $set: { paged: true, lastAccountId: null } },
    );
  }

  /** Nothing is attempted before `resumeAt` (the sender's daily quota). */
  async pause(id: string, resumeAt: Date): Promise<void> {
    await this.model.updateOne({ _id: { $eq: id } }, { $set: { resumeAt } });
  }

  /** Finishes the run, once: null when it was finished already. */
  async finish(id: string, at: Date, outcome: DigestRunOutcome): Promise<DigestRunRecord | null> {
    const row = await this.model
      .findOneAndUpdate(
        { _id: { $eq: id }, finishedAt: null },
        { $set: { finishedAt: at, outcome, lastAccountId: null } },
        { returnDocument: 'after' },
      )
      .lean<Row>()
      .exec();
    return row ? toRecord(row) : null;
  }
}
