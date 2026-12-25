// AR-08: the only file that touches the digest run model: the job's own record of its runs
// (SPEC-008, AR-03). One run a Brasília day and kind, held by the unique index.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import { isDuplicateKey } from '../../common/mongo/duplicate-key.js';
import { serverOperators } from '../../common/mongo/query-safety.js';
import {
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

  /** The end of the newest window a FINISHED run covered; null before the first. */
  async findCoveredUpTo(): Promise<Date | null> {
    const run = await this.first({ finishedAt: serverOperators({ $ne: null }) }, { upTo: -1 });
    return run?.upTo ?? null;
  }

  /** The newest first run that has not finished. */
  findOpenPrime(): Promise<DigestRunRecord | null> {
    return this.first({ kind: 'PRIME', finishedAt: null }, { upTo: -1 });
  }

  /** The start of the newest first run, finished or not: nothing from before it is told. */
  async findPrimedUpTo(): Promise<Date | null> {
    return (await this.first({ kind: 'PRIME' }, { upTo: -1 }))?.upTo ?? null;
  }

  /**
   * A run left unfinished on an earlier day is not gone on with; its cursor, the one account id a
   * run holds, is cleared.
   */
  async dropCursorsBefore(day: string): Promise<void> {
    await this.model.updateMany(
      {
        kind: 'SEND',
        day: serverOperators({ $lt: day }),
        lastAccountId: serverOperators({ $ne: null }),
      },
      { $set: { lastAccountId: null } },
    );
  }

  /** Counts one account's result and, when paging, moves the cursor past it. */
  async record(id: string, result: string | null, lastAccountId?: string): Promise<void> {
    if (result === null && lastAccountId === undefined) return;
    await this.model.updateOne(
      { _id: { $eq: id } },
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
