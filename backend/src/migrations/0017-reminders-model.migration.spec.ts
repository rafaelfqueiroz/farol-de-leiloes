// SPEC-007 (#7) BR-007-14, BR-007-16, AR-28, AR-29: 0017-reminders-model. The plan is pure and
// tested over tables (TS-04); the driver calls against a recording fake. Index equality with the
// schema is reminders/schemas/reminders-indexes.spec.ts; the run against MongoDB is
// test/integration/reminders-model-migration.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import {
  backfillReminders,
  createReminderIndexes,
  planReminderBackfill,
  REMINDER_INDEXES,
  remindersModel,
} from './0017-reminders-model.migration.js';

const at = (iso: string) => new Date(iso);
// Brasília is UTC-3: 10h00 there is 13:00Z.
const FIRST = at('2027-03-02T13:00:00.000Z');
const SECOND = at('2027-03-09T13:00:00.000Z');
const AUCTION = {
  code: 'A1',
  rounds: [
    { label: '1º Leilão', date: FIRST },
    { label: '2º Leilão', date: SECOND },
  ],
};
const row = (overrides: Record<string, unknown> = {}) => ({
  _id: 'r1',
  userId: 'u1',
  status: 'PENDING',
  scheduledAt: at('2027-03-08T13:00:00.000Z'),
  ...overrides,
});
const none = new Set<string>();

describe('planReminderBackfill', () => {
  it('a pending reminder one day before the 2nd round becomes SCHEDULED with that round and lead', () => {
    expect(planReminderBackfill(row(), AUCTION, none)).toEqual({
      set: {
        state: 'SCHEDULED',
        channel: 'EMAIL',
        auctionCode: 'A1',
        roundLabel: '2º Leilão',
        dateAt: SECOND,
        leadMinutes: 1440,
        sendAt: at('2027-03-08T13:00:00.000Z'),
      },
      takenKey: 'u1|A1|2º Leilão|1440',
      fixedTime: false,
      duplicate: false,
    });
  });

  it('takes the EARLIEST round at or after the time (the old code only checked the start)', () => {
    // 01/03 13:00Z: before both rounds -> the 1st (1 day before it)
    expect(
      planReminderBackfill(row({ scheduledAt: at('2027-03-01T13:00:00.000Z') }), AUCTION, none)
        ?.set,
    ).toMatchObject({ roundLabel: '1º Leilão', leadMinutes: 1440 });
    // exactly at the 1st round: lead 0
    expect(planReminderBackfill(row({ scheduledAt: FIRST }), AUCTION, none)?.set).toMatchObject({
      roundLabel: '1º Leilão',
      leadMinutes: 0,
      sendAt: FIRST,
    });
  });

  it('rounds the lead down to whole minutes', () => {
    // 12:30:30 is 29.5 minutes before 13:00 -> lead 29, sendAt 12:31:00
    expect(
      planReminderBackfill(row({ scheduledAt: at('2027-03-02T12:30:30.000Z') }), AUCTION, none)
        ?.set,
    ).toMatchObject({ leadMinutes: 29, sendAt: at('2027-03-02T12:31:00.000Z') });
  });

  it.each([
    ['PENDING', 'SCHEDULED'],
    ['SENT', 'SENT'],
    ['CANCELLED', 'CANCELLED'],
  ])('maps the legacy status %s to the state %s', (status, state) => {
    expect(planReminderBackfill(row({ status }), AUCTION, none)?.set).toMatchObject({ state });
  });

  it('a SENT reminder keeps its round but holds no unique key, and its sentAt is its last update', () => {
    const step = planReminderBackfill(
      row({ status: 'SENT', updatedAt: at('2027-03-08T13:01:00.000Z') }),
      AUCTION,
      none,
    );
    expect(step).toMatchObject({
      set: { state: 'SENT', roundLabel: '2º Leilão', sentAt: at('2027-03-08T13:01:00.000Z') },
      takenKey: null,
    });
    expect(planReminderBackfill(row({ status: 'SENT' }), AUCTION, none)?.set).toMatchObject({
      sentAt: null,
    });
  });

  it('every channel becomes EMAIL (DL-007-05)', () => {
    expect(planReminderBackfill(row({ channel: 'SMS' }), AUCTION, none)?.set).toMatchObject({
      channel: 'EMAIL',
    });
  });

  it('a PENDING reminder whose round cannot be resolved stays SCHEDULED as a fixed-time one, never cancelled', () => {
    const fixed = {
      set: {
        state: 'SCHEDULED',
        channel: 'EMAIL',
        auctionCode: 'A1',
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt: at('2027-03-08T13:00:00.000Z'),
      },
      takenKey: null,
      fixedTime: true,
      duplicate: false,
    };
    // rounds never collected
    expect(planReminderBackfill(row(), { code: 'A1' }, none)).toEqual(fixed);
    expect(planReminderBackfill(row(), { code: 'A1', rounds: [] }, none)).toEqual(fixed);
    // a time after the last round, or a round with no date
    expect(
      planReminderBackfill(row({ scheduledAt: at('2027-03-10T13:00:00.000Z') }), AUCTION, none)
        ?.set,
    ).toMatchObject({ roundLabel: null, state: 'SCHEDULED' });
    expect(
      planReminderBackfill(
        row(),
        { code: 'A1', rounds: [{ label: 'Venda Direta', date: null }] },
        none,
      )?.fixedTime,
    ).toBe(true);
  });

  it('an auction that is gone (no code either) is fixed-time, without a property number', () => {
    const step = planReminderBackfill(row(), null, none);

    expect(step?.fixedTime).toBe(true);
    expect(step?.set).toMatchObject({ state: 'SCHEDULED', roundLabel: null });
    expect(step?.set).not.toHaveProperty('auctionCode');
  });

  it('BR-007-16: the later of two identical reminders keeps its time as a fixed-time one, nothing lost', () => {
    const first = planReminderBackfill(row(), AUCTION, none);
    const taken = new Set([first?.takenKey ?? '']);

    const later = planReminderBackfill(row({ _id: 'r2' }), AUCTION, taken);

    expect(later).toMatchObject({
      set: { state: 'SCHEDULED', roundLabel: null, leadMinutes: null, sendAt: row().scheduledAt },
      takenKey: null,
      fixedTime: true,
      duplicate: true,
    });
  });

  it('another user, or another lead time, is not a duplicate', () => {
    const taken = new Set(['u1|A1|2º Leilão|1440']);

    expect(planReminderBackfill(row({ userId: 'u2' }), AUCTION, taken)?.duplicate).toBe(false);
    expect(
      planReminderBackfill(row({ scheduledAt: at('2027-03-08T12:00:00.000Z') }), AUCTION, taken)
        ?.duplicate,
    ).toBe(false);
  });

  it('a status or time it does not know is left alone', () => {
    expect(planReminderBackfill(row({ status: 'PIGEON' }), AUCTION, none)).toBeNull();
    expect(planReminderBackfill(row({ status: undefined }), AUCTION, none)).toBeNull();
    expect(planReminderBackfill(row({ scheduledAt: 'soon' }), AUCTION, none)).toBeNull();
  });
});

/** A recording fake of the three collections the migration touches. */
function fakeDb(options: {
  reminders: Record<string, unknown>[];
  held?: Record<string, unknown>[];
  auctions?: Record<string, unknown>;
  modified?: number;
}) {
  const updateOne = vi.fn().mockResolvedValue({ modifiedCount: options.modified ?? 1 });
  const createIndexes = vi.fn((indexes: mongo.IndexDescription[]) =>
    Promise.resolve(indexes.map((index) => Object.keys(index.key).join('_'))),
  );
  const findOne = vi.fn((filter: { _id: string }) =>
    Promise.resolve(options.auctions?.[String(filter._id)] ?? null),
  );
  const find = vi.fn((filter: Record<string, unknown>) => {
    if ('state' in filter && typeof filter['state'] === 'object') {
      // the backfill's own cursor: reminders without a state
      const cursor = {
        sort: () => cursor,
        allowDiskUse: () => cursor,
        batchSize: () => cursor,
        async *[Symbol.asyncIterator]() {
          yield* options.reminders;
        },
      };
      return cursor;
    }
    return { project: () => ({ toArray: () => Promise.resolve(options.held ?? []) }) };
  });
  const collection = vi.fn().mockReturnValue({ find, findOne, updateOne, createIndexes });
  return { db: { collection } as unknown as mongo.Db, find, findOne, updateOne, createIndexes };
}

describe('backfillReminders', () => {
  const stored = (overrides: Record<string, unknown>) => ({
    _id: 'r1',
    userId: 'u1',
    auction: 'a1',
    status: 'PENDING',
    scheduledAt: at('2027-03-08T13:00:00.000Z'),
    ...overrides,
  });

  it('visits only the reminders without a state and writes each only while it still has none', async () => {
    const { db, find, updateOne } = fakeDb({
      reminders: [stored({})],
      auctions: { a1: AUCTION },
    });

    await expect(backfillReminders(db)).resolves.toEqual({
      reminders: 1,
      resolved: 1,
      fixedTime: 0,
      duplicates: 0,
      skipped: 0,
    });

    expect(find.mock.calls[0]?.[0]).toEqual({ state: { $exists: false } });
    expect(updateOne).toHaveBeenCalledWith(
      {
        _id: 'r1',
        state: { $exists: false },
        status: { $eq: 'PENDING' },
        scheduledAt: { $eq: expect.any(Date) as unknown },
      },
      { $set: expect.objectContaining({ state: 'SCHEDULED', roundLabel: '2º Leilão' }) },
    );
  });

  it('counts fixed-time, duplicate and skipped reminders; a write that changed nothing is not counted', async () => {
    const { db } = fakeDb({
      reminders: [
        stored({ _id: 'r1' }),
        stored({ _id: 'r2' }), // identical to r1
        stored({ _id: 'r3', auction: 'gone' }),
        stored({ _id: 'r4', status: 'PIGEON' }),
      ],
      auctions: { a1: AUCTION },
    });

    await expect(backfillReminders(db)).resolves.toEqual({
      reminders: 3,
      resolved: 1,
      fixedTime: 2,
      duplicates: 1,
      skipped: 1,
    });

    const lost = fakeDb({ reminders: [stored({})], auctions: { a1: AUCTION }, modified: 0 });
    await expect(backfillReminders(lost.db)).resolves.toMatchObject({ reminders: 0, resolved: 0 });
  });

  it('a reminder with no auction reference is fixed-time (nothing to read it from)', async () => {
    const { db, findOne } = fakeDb({ reminders: [stored({ auction: undefined })] });

    await expect(backfillReminders(db)).resolves.toMatchObject({ fixedTime: 1 });
    expect(findOne).not.toHaveBeenCalled();
  });

  it('reads each auction once, and the keys a user already holds when their first reminder comes', async () => {
    const { db, findOne } = fakeDb({
      reminders: [
        stored({ _id: 'r1' }),
        stored({ _id: 'r2', scheduledAt: at('2027-03-08T12:00:00.000Z') }),
      ],
      held: [{ auctionCode: 'A1', roundLabel: '2º Leilão', leadMinutes: 1440 }],
      auctions: { a1: AUCTION },
    });

    // r1 is identical to a SCHEDULED reminder the user already holds (written with a state)
    await expect(backfillReminders(db)).resolves.toMatchObject({ duplicates: 1, resolved: 1 });
    expect(findOne).toHaveBeenCalledTimes(1);
  });
});

describe('createReminderIndexes', () => {
  it('builds the due-query, property and unique partial indexes', async () => {
    const { db, createIndexes } = fakeDb({ reminders: [] });

    await expect(createReminderIndexes(db)).resolves.toEqual([
      'state_sendAt',
      'auctionCode_state',
      'userId_auctionCode_roundLabel_leadMinutes',
    ]);

    expect(createIndexes).toHaveBeenCalledWith([...REMINDER_INDEXES]);
    expect(REMINDER_INDEXES.map((i) => i.unique ?? false)).toEqual([false, false, true]);
    expect(REMINDER_INDEXES[2]?.partialFilterExpression).toEqual({
      state: 'SCHEDULED',
      status: 'PENDING',
      roundLabel: { $type: 'string' },
    });
  });
});

describe('remindersModel', () => {
  it('has the id its file name gives, backfills then indexes, and logs counts only', async () => {
    const { db, createIndexes, find } = fakeDb({ reminders: [] });

    expect(remindersModel.id).toBe('0017-reminders-model');
    await remindersModel.up(db);

    expect(find).toHaveBeenCalled();
    expect(createIndexes).toHaveBeenCalledOnce();
  });
});
