// SPEC-009 BR-009-16, BR-009-17 / AR-30: the account status history is insert-only on a real MongoDB:
// the schema's middleware refuses every update, replace, delete, bulk write and re-save of an entry
// (the repository exposes none of them; test/structural/account-status-events-append-only.spec.ts
// holds the source), and the history is read newest first and cut at its limit.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { type Connection, type Model, Types } from 'mongoose';
import {
  AccountStatusEventsRepository,
  HISTORY_LIMIT,
} from '../../src/admin-accounts/account-status-events.repository.js';
import { AccountStatusReasonsRepository } from '../../src/admin-accounts/account-status-reasons.repository.js';
import { AdminAccountsModule } from '../../src/admin-accounts/admin-accounts.module.js';
import {
  type AccountStatusEventDocument,
  AccountStatusEventEntity,
} from '../../src/admin-accounts/schemas/account-status-event.schema.js';
import {
  type AccountStatusReasonDocument,
  AccountStatusReasonEntity,
} from '../../src/admin-accounts/schemas/account-status-reason.schema.js';
import { createAuthTestApp, type AuthTestApp } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';

describe('the account status history is insert-only (AR-30)', () => {
  const db = useTestDatabase();
  let harness: AuthTestApp;
  let events: Model<AccountStatusEventDocument>;
  let repository: AccountStatusEventsRepository;
  let reasonModel: Model<AccountStatusReasonDocument>;
  let reasons: AccountStatusReasonsRepository;
  const admin = new Types.ObjectId().toHexString();

  const entry = (
    userId: string,
    minutes: number,
    action: 'deactivated' | 'reactivated' = 'deactivated',
  ) => ({
    userId,
    action,
    adminUserId: admin,
    hasReason: true,
    at: new Date(Date.UTC(2099, 0, 15, 12, minutes)),
  });
  const minutesOf = (history: { at: Date }[]) => history.map((e) => e.at.getUTCMinutes());

  beforeAll(async () => {
    harness = await createAuthTestApp(db, [AdminAccountsModule], { REMINDERS_ENABLED: 'false' });
    await harness.moduleRef.get<Connection>(getConnectionToken()).syncIndexes();
    events = harness.moduleRef.get(getModelToken(AccountStatusEventEntity.name), { strict: false });
    repository = harness.moduleRef.get(AccountStatusEventsRepository);
    reasonModel = harness.moduleRef.get(getModelToken(AccountStatusReasonEntity.name), {
      strict: false,
    });
    reasons = harness.moduleRef.get(AccountStatusReasonsRepository);
  });

  afterAll(async () => {
    await harness.app.close();
  });

  it('appends an entry and reads it back newest first, as plain values, under the id it answered', async () => {
    const user = new Types.ObjectId().toHexString();
    const first = await repository.append(entry(user, 1));
    const third = await repository.append({ ...entry(user, 3, 'reactivated'), hasReason: false });
    const second = await repository.append(entry(user, 2));

    expect(await repository.historyOf(user)).toEqual([
      {
        id: third,
        action: 'reactivated',
        adminUserId: admin,
        hasReason: false,
        at: new Date('2099-01-15T12:03:00Z'),
      },
      {
        id: second,
        action: 'deactivated',
        adminUserId: admin,
        hasReason: true,
        at: new Date('2099-01-15T12:02:00Z'),
      },
      {
        id: first,
        action: 'deactivated',
        adminUserId: admin,
        hasReason: true,
        at: new Date('2099-01-15T12:01:00Z'),
      },
    ]);
  });

  it('reads one account’s history only, and nothing for a malformed id', async () => {
    const one = new Types.ObjectId().toHexString();
    const other = new Types.ObjectId().toHexString();
    await repository.append(entry(one, 1));
    await repository.append(entry(other, 2));

    expect(minutesOf(await repository.historyOf(one))).toEqual([1]);
    expect(await repository.historyOf('nao-e-um-id')).toEqual([]);
  });

  it(`cuts a long history at the newest ${HISTORY_LIMIT} entries`, async () => {
    const user = new Types.ObjectId().toHexString();
    await events.insertMany(
      Array.from({ length: HISTORY_LIMIT + 5 }, (_, i) => ({
        ...entry(user, 0),
        userId: new Types.ObjectId(user),
        adminUserId: new Types.ObjectId(admin),
        at: new Date(Date.UTC(2099, 0, 1) + i * 60_000),
      })),
    );

    const history = await repository.historyOf(user);

    expect(history).toHaveLength(HISTORY_LIMIT);
    const minute = (i: number) => new Date(Date.UTC(2099, 0, 1) + i * 60_000);
    expect(history[0]?.at).toEqual(minute(HISTORY_LIMIT + 4));
    expect(history[HISTORY_LIMIT - 1]?.at).toEqual(minute(5));
  });

  it.each([
    [
      'updateOne',
      (model: Model<AccountStatusEventDocument>) =>
        model.updateOne({}, { $set: { hasReason: false } }).exec(),
    ],
    [
      'updateMany',
      (model: Model<AccountStatusEventDocument>) =>
        model.updateMany({}, { $set: { hasReason: false } }).exec(),
    ],
    [
      'findOneAndUpdate',
      (model: Model<AccountStatusEventDocument>) =>
        model.findOneAndUpdate({}, { $set: { hasReason: false } }).exec(),
    ],
    [
      'replaceOne',
      (model: Model<AccountStatusEventDocument>) =>
        model.replaceOne({}, { hasReason: false }).exec(),
    ],
    ['deleteOne', (model: Model<AccountStatusEventDocument>) => model.deleteOne({}).exec()],
    ['deleteMany', (model: Model<AccountStatusEventDocument>) => model.deleteMany({}).exec()],
    [
      'findOneAndDelete',
      (model: Model<AccountStatusEventDocument>) => model.findOneAndDelete({}).exec(),
    ],
    [
      'bulkWrite',
      (model: Model<AccountStatusEventDocument>) =>
        model.bulkWrite([{ deleteMany: { filter: {} } }]),
    ],
  ])('the model refuses %s: the history is append-only', async (_name, run) => {
    const user = new Types.ObjectId().toHexString();
    await repository.append(entry(user, 1));
    const before = await events.countDocuments();

    await expect(run(events)).rejects.toThrow('append-only');

    expect(await events.countDocuments()).toBe(before);
    expect((await repository.historyOf(user))[0]?.hasReason).toBe(true);
  });

  it('the model refuses to save an entry that is already stored', async () => {
    const user = new Types.ObjectId().toHexString();
    await repository.append(entry(user, 1));
    const stored = await events.findOne({ userId: user }).exec();
    if (!stored) throw new Error('the entry was not stored');
    stored.hasReason = false;

    await expect(stored.save()).rejects.toThrow('append-only');
    expect((await repository.historyOf(user))[0]?.hasReason).toBe(true);
  });

  describe('the texts of the entries (BR-010-15)', () => {
    const account = () => new Types.ObjectId().toHexString();
    const eventId = () => new Types.ObjectId().toHexString();

    it('reads the texts of the entries asked for, of that account only', async () => {
      const [one, other] = [account(), account()];
      const [first, second, foreign] = [eventId(), eventId(), eventId()];
      await reasons.add({ eventId: first, userId: one, text: 'primeiro' });
      await reasons.add({ eventId: second, userId: one, text: 'segundo' });
      await reasons.add({ eventId: foreign, userId: other, text: 'de outra conta' });

      expect(await reasons.textsOf(one, [first, foreign])).toEqual(new Map([[first, 'primeiro']]));
      expect(await reasons.textsOf(one, [])).toEqual(new Map());
      expect(await reasons.textsOf('nao-e-um-id', [first])).toEqual(new Map());
    });

    it('holds at most one text per entry (the unique index)', async () => {
      const [user, id] = [account(), eventId()];
      await reasons.add({ eventId: id, userId: user, text: 'um' });

      await expect(reasons.add({ eventId: id, userId: user, text: 'dois' })).rejects.toThrow(
        /E11000/,
      );
    });

    it('the purge deletes the account’s texts and no other’s, and again deletes nothing', async () => {
      const [one, other] = [account(), account()];
      const [first, kept] = [eventId(), eventId()];
      await reasons.add({ eventId: first, userId: one, text: 'apagar' });
      await reasons.add({ eventId: eventId(), userId: one, text: 'apagar tambem' });
      await reasons.add({ eventId: kept, userId: other, text: 'fica' });

      expect(await reasons.purgeAccountByJob(one)).toBe(2);
      expect(await reasons.purgeAccountByJob(one)).toBe(0);
      expect(await reasons.purgeAccountByJob('nao-e-um-id')).toBe(0);
      expect(await reasons.textsOf(other, [kept])).toEqual(new Map([[kept, 'fica']]));
    });

    it.each([
      ['updateOne', () => reasonModel.updateOne({}, { $set: { text: 'x' } }).exec()],
      ['updateMany', () => reasonModel.updateMany({}, { $set: { text: 'x' } }).exec()],
      ['findOneAndUpdate', () => reasonModel.findOneAndUpdate({}, { $set: { text: 'x' } }).exec()],
      ['replaceOne', () => reasonModel.replaceOne({}, { text: 'x' }).exec()],
      ['bulkWrite', () => reasonModel.bulkWrite([{ deleteMany: { filter: {} } }])],
    ])('a stored text is never edited: the model refuses %s', async (_name, run) => {
      await expect(run()).rejects.toThrow('never edited');
    });

    it('the model refuses to save a text that is already stored', async () => {
      const [user, id] = [account(), eventId()];
      await reasons.add({ eventId: id, userId: user, text: 'original' });
      const stored = await reasonModel.findOne({ eventId: id }).exec();
      if (!stored) throw new Error('the text was not stored');
      stored.text = 'editado';

      await expect(stored.save()).rejects.toThrow('never edited');
      expect(await reasons.textsOf(user, [id])).toEqual(new Map([[id, 'original']]));
    });
  });
});
