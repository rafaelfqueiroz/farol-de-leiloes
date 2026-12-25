// Integration: at most REMINDERS_MAX_CREATED_PER_DAY new reminders per account in 24 hours, against a
// real MongoDB (Testcontainers, TESTING §2) through the real API (SPEC-007, AR-15, AR-43). The
// account's reminder records created in the last 24 hours count, whatever their state now.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { RemindersModule } from '../../src/reminders/reminders.module.js';
import { ReminderEntity } from '../../src/reminders/schemas/reminder.schema.js';
import { AUTH_TEST_START } from '../support/auth-test-app.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from '../isolation/support/isolation-app.js';

const PER_DAY = 3;
const CODE = 'DAY0001';
// The harness clock starts on 2099-01-15T12:00Z (AUTH_TEST_START).
const ROUND = '2099-02-08T13:00:00.000Z';
const REACHED = { code: 'REMINDER_DAILY_LIMIT_REACHED', context: { limit: PER_DAY } };
const DAY_MS = 24 * 60 * 60 * 1000;

interface Plan {
  stage?: string;
  indexName?: string;
  inputStage?: Plan;
  inputStages?: Plan[];
  queryPlan?: Plan;
}

/** Every stage of a winning plan, the top one first. */
const stagesOf = (plan: Plan): Plan[] => [
  plan,
  ...[plan.queryPlan, plan.inputStage, ...(plan.inputStages ?? [])].flatMap((child) =>
    child ? stagesOf(child) : [],
  ),
];

describe('reminders: new reminders in 24 hours (integration)', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let reminders: Model<ReminderEntity>;
  let accounts = 0;

  const account = () => app.signUp(`dia-${(accounts += 1)}`);
  // Each lead time is a different reminder, so the unique index never answers instead.
  const create = (who: TestAccount, leadMinutes: number): request.Test =>
    app.as(who).post('/api/reminders').send({
      auctionCode: CODE,
      roundLabel: '1º Leilão',
      leadMinutes,
    });
  const idOf = (answer: request.Response) => (answer.body as { _id: string })._id;
  const recordsOf = (who: TestAccount) =>
    reminders.collection.countDocuments({ userId: new Types.ObjectId(who.id) });
  /** `createdAt` is immutable through Mongoose: the driver moves a record back in time. */
  const createdAgo = (id: string, milliseconds: number) =>
    reminders.collection.updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { createdAt: new Date(AUTH_TEST_START.getTime() - milliseconds) } },
    );

  beforeAll(async () => {
    app = await createIsolationApp(db, [AuctionsModule, RemindersModule], {
      REMINDERS_ENABLED: 'true', // no cron here
      REMINDERS_MAX_CREATED_PER_DAY: String(PER_DAY),
    });
    reminders = app.harness.moduleRef.get<Model<ReminderEntity>>(
      getModelToken(ReminderEntity.name),
    );
    const auctions = app.harness.moduleRef.get<Model<AuctionEntity>>(
      getModelToken(AuctionEntity.name),
    );
    await waitForIndexes(reminders);
    await auctions.collection.insertOne({
      code: CODE,
      available: true,
      rounds: [{ label: '1º Leilão', minimumPrice: null, date: new Date(ROUND) }],
      updatedAt: new Date('2999-01-01T00:00:00.000Z'),
    } as never);
  });

  beforeEach(() => app.harness.clock.set(AUTH_TEST_START));

  afterAll(async () => {
    await app.close();
  });

  it('accepts that many new reminders and refuses the next, saving nothing', async () => {
    const who = await account();
    for (let lead = 1; lead <= PER_DAY; lead++) await create(who, lead).expect(201);

    expect((await create(who, 100).expect(409)).body).toEqual(REACHED);

    expect(await recordsOf(who)).toBe(PER_DAY);
  });

  it('counts a record whatever its state now', async () => {
    const who = await account();
    for (const [index, state] of ['SENT', 'CANCELLED', 'FAILED'].entries()) {
      const id = idOf(await create(who, index + 1).expect(201));
      await reminders.collection.updateOne({ _id: new Types.ObjectId(id) }, { $set: { state } });
    }

    expect((await create(who, 100).expect(409)).body).toEqual(REACHED);
  });

  it('a deleted reminder leaves no record, so it no longer counts', async () => {
    const who = await account();
    const first = idOf(await create(who, 1).expect(201));
    await create(who, 2).expect(201);
    await create(who, 3).expect(201);
    await create(who, 4).expect(409);

    await app.as(who).delete(`/api/reminders/${first}`).expect(204);

    await create(who, 4).expect(201);
  });

  it('changing a reminder creates nothing', async () => {
    const who = await account();
    const first = idOf(await create(who, 1).expect(201));
    await create(who, 2).expect(201);

    await app.as(who).patch(`/api/reminders/${first}`).send({ leadMinutes: 60 }).expect(200);

    await create(who, 3).expect(201);
  });

  it('the 24 hours are rolling: a record made exactly 24 hours ago is out, a millisecond later is in', async () => {
    const who = await account();
    const first = idOf(await create(who, 1).expect(201));
    await create(who, 2).expect(201);
    await create(who, 3).expect(201);

    await createdAgo(first, DAY_MS - 1);
    expect((await create(who, 4).expect(409)).body).toEqual(REACHED);
    await createdAgo(first, DAY_MS);
    await create(who, 4).expect(201);
  });

  it('AR-15: with one place left, requests at the same time leave at most one more record', async () => {
    const who = await account();
    for (let lead = 1; lead < PER_DAY; lead++) await create(who, lead).expect(201);

    const answers = await Promise.all([10, 11, 12, 13, 14].map((lead) => create(who, lead)));

    const created = answers.filter((answer) => answer.status === 201);
    expect(created.length).toBeLessThanOrEqual(1);
    for (const answer of answers.filter((each) => each.status !== 201)) {
      expect(answer.body).toEqual(REACHED);
    }
    expect(await recordsOf(who)).toBe(PER_DAY - 1 + created.length);
  });

  it('TS-27: the count is read through an index that starts with the account, never a collection scan', async () => {
    const who = await account();
    await create(who, 1).expect(201);

    const explained = (await reminders.collection
      .find({
        userId: new Types.ObjectId(who.id),
        createdAt: { $gt: new Date(AUTH_TEST_START.getTime() - DAY_MS) },
      })
      .explain('queryPlanner')) as unknown as { queryPlanner: { winningPlan: Plan } };

    const stages = stagesOf(explained.queryPlanner.winningPlan);
    expect(stages.map((stage) => stage.stage)).not.toContain('COLLSCAN');
    expect(stages.map((stage) => stage.indexName).filter(Boolean)).toEqual([
      expect.stringMatching(/^userId_1/),
    ]);
  });
});
