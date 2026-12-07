// Integration: the per-account limit on scheduled reminders against a real MongoDB (Testcontainers,
// TESTING §2) through the real API (SPEC-007, AR-15, AR-43). An account holds at most
// REMINDERS_MAX_PER_USER scheduled reminders; the next create is REMINDER_LIMIT_REACHED with the
// limit in its context, and requests that race for the last place never leave the account over it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { RemindersModule } from '../../src/reminders/reminders.module.js';
import { ReminderEntity } from '../../src/reminders/schemas/reminder.schema.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from '../isolation/support/isolation-app.js';

const LIMIT = 3;
const CODE = 'LIM0001';
// The harness clock starts on 2099-01-15T12:00Z (AUTH_TEST_START).
const ROUND = '2099-02-08T13:00:00.000Z';
const LIMIT_REACHED = { code: 'REMINDER_LIMIT_REACHED', context: { limit: LIMIT } };

describe('reminders: the per-account limit (integration)', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let reminders: Model<ReminderEntity>;

  // Each lead time is a different reminder, so the unique index never answers instead.
  const create = (who: TestAccount, leadMinutes: number): request.Test =>
    app.as(who).post('/api/reminders').send({
      auctionCode: CODE,
      roundLabel: '1º Leilão',
      leadMinutes,
    });
  const heldBy = (who: TestAccount) => reminders.countDocuments({ userId: who.id });

  beforeAll(async () => {
    app = await createIsolationApp(db, [AuctionsModule, RemindersModule], {
      REMINDERS_ENABLED: 'true', // no cron here
      REMINDERS_MAX_PER_USER: String(LIMIT),
    });
    reminders = app.harness.moduleRef.get<Model<ReminderEntity>>(
      getModelToken(ReminderEntity.name),
    );
    const auctions = app.harness.moduleRef.get<Model<AuctionEntity>>(
      getModelToken(AuctionEntity.name),
    );
    await reminders.init();
    await auctions.collection.insertOne({
      code: CODE,
      available: true,
      rounds: [{ label: '1º Leilão', minimumPrice: null, date: new Date(ROUND) }],
      updatedAt: new Date('2999-01-01T00:00:00.000Z'),
    } as never);
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts reminders up to the limit and refuses the next with the limit in its context', async () => {
    const [ana] = (await app.signUpAll('ana')) as [TestAccount];
    for (let lead = 1; lead <= LIMIT; lead++) await create(ana, lead).expect(201);

    const refused = await create(ana, 100).expect(409);

    expect(refused.body).toEqual(LIMIT_REACHED);
    expect(await heldBy(ana)).toBe(LIMIT);
  });

  it('a deleted reminder frees its place', async () => {
    const [bia] = (await app.signUpAll('bia')) as [TestAccount];
    const first = await create(bia, 1).expect(201);
    await create(bia, 2).expect(201);
    await create(bia, 3).expect(201);
    await create(bia, 4).expect(409);

    await app
      .as(bia)
      .delete(`/api/reminders/${(first.body as { _id: string })._id}`)
      .expect(204);

    await create(bia, 4).expect(201);
  });

  it('one that is no longer scheduled (sent) does not count', async () => {
    const [caio] = (await app.signUpAll('caio')) as [TestAccount];
    const first = await create(caio, 1).expect(201);
    await create(caio, 2).expect(201);
    await create(caio, 3).expect(201);
    await reminders.updateOne(
      { _id: (first.body as { _id: string })._id },
      { $set: { state: 'SENT', status: 'SENT' } },
    );

    await create(caio, 4).expect(201);
    await create(caio, 5).expect(409);
  });

  it('AR-15: with one place left, requests at the same time leave at most one more reminder', async () => {
    const [dani] = (await app.signUpAll('dani')) as [TestAccount];
    for (let lead = 1; lead < LIMIT; lead++) await create(dani, lead).expect(201);

    const answers = await Promise.all([10, 11, 12, 13, 14].map((lead) => create(dani, lead)));

    const created = answers.filter((answer) => answer.status === 201);
    const refused = answers.filter((answer) => answer.status === 409);
    expect(created.length).toBeLessThanOrEqual(1);
    expect(created.length + refused.length).toBe(answers.length);
    for (const answer of refused) expect(answer.body).toEqual(LIMIT_REACHED);
    expect(await heldBy(dani)).toBeLessThanOrEqual(LIMIT);
    expect(await heldBy(dani)).toBe(LIMIT - 1 + created.length);
  });

  // AR-28 contract, TS-24: what counts as scheduled is the `state` alone, read from rows as a
  // delivery or 0019 left them, seeded directly (not through create). A SENDING row may still carry
  // the legacy `status` 0019 leaves it (AR-15); no other legacy field is read.
  describe('what counts as scheduled (AR-28 contract)', () => {
    const SENDAT = new Date('2099-03-01T13:00:00.000Z');
    const seed = (who: TestAccount, fields: Record<string, unknown>) =>
      reminders.collection.insertOne({
        userId: new Types.ObjectId(who.id),
        auction: new Types.ObjectId(),
        auctionCode: CODE,
        roundLabel: null, // a fixed-time row: outside the unique index
        dateAt: null,
        leadMinutes: null,
        sendAt: SENDAT,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...fields,
      } as never);
    const twoScheduled = async (who: TestAccount) => {
      await seed(who, { state: 'SCHEDULED' });
      await seed(who, { state: 'SCHEDULED' });
    };

    it.each([
      ['a scheduled one', { state: 'SCHEDULED' }],
      ['one being sent', { state: 'SENDING' }],
      [
        'one being sent that keeps its legacy fields',
        { state: 'SENDING', status: 'PENDING', scheduledAt: SENDAT },
      ],
    ])('%s counts: the next create is refused', async (_name, row) => {
      const [who] = (await app.signUpAll('legacy-a')) as [TestAccount];
      await twoScheduled(who);
      await seed(who, row);

      expect((await create(who, 1).expect(409)).body).toEqual(LIMIT_REACHED);
    });

    it.each([
      ['a failed one', { state: 'FAILED' }],
      ['a cancelled one', { state: 'CANCELLED' }],
      ['a sent one', { state: 'SENT' }],
      ['a sent one with a stale legacy status', { state: 'SENT', status: 'PENDING' }],
    ])('%s does not count: the next create is accepted', async (_name, row) => {
      const [who] = (await app.signUpAll('legacy-b')) as [TestAccount];
      await twoScheduled(who);
      await seed(who, row);

      await create(who, 1).expect(201);
    });
  });
});
