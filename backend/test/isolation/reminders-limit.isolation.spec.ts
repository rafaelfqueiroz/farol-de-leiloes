// SPEC-002 BR-002-02 / TS-13: the reminder limit counts the account's OWN reminders only. Another
// account holding the limit does not use up this account's places, and one account's refusal never
// touches the other's reminders.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { RemindersModule } from '../../src/reminders/reminders.module.js';
import { ReminderEntity } from '../../src/reminders/schemas/reminder.schema.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from './support/isolation-app.js';
import { isolationSpecFor } from './support/isolation-spec.js';

const CODE = 'ISOLIM01';
const ROUND = '2099-02-01T13:00:00.000Z';
const LIMIT = 2;
const PER_DAY = 3;

isolationSpecFor('ReminderEntity', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let a: TestAccount;
  let b: TestAccount;

  const create = (who: TestAccount, leadMinutes: number) =>
    app
      .as(who)
      .post('/api/reminders')
      .send({ auctionCode: CODE, roundLabel: '1º Leilão', leadMinutes });
  const totalOf = async (who: TestAccount) =>
    ((await app.as(who).get('/api/reminders').expect(200)).body as { total: number }).total;

  beforeAll(async () => {
    app = await createIsolationApp(db, [AuctionsModule, RemindersModule], {
      REMINDERS_ENABLED: 'true',
      REMINDERS_MAX_PER_USER: String(LIMIT),
      REMINDERS_MAX_CREATED_PER_DAY: String(PER_DAY),
    });
    await app.harness.moduleRef.get<Model<unknown>>(getModelToken(ReminderEntity.name)).init();
    const auctions = app.harness.moduleRef.get<Model<unknown>>(getModelToken(AuctionEntity.name));
    await auctions.collection.insertOne({
      code: CODE,
      available: true,
      rounds: [{ label: '1º Leilão', minimumPrice: null, date: new Date(ROUND) }],
      updatedAt: new Date('2999-01-01T00:00:00.000Z'),
    } as never);
    [a, b] = (await app.signUpAll('a', 'b')) as [TestAccount, TestAccount];
  });

  afterAll(async () => {
    await app.close();
  });

  it('BR-002-02: B holding the limit leaves A its own places, and A’s refusal leaves B’s untouched', async () => {
    for (let lead = 1; lead <= LIMIT; lead++) await create(b, lead).expect(201);
    await create(b, 99).expect(409);

    // A holds none of its own: B's reminders are not counted against it.
    await create(a, 1).expect(201);
    await create(a, 2).expect(201);
    const refused = await create(a, 3).expect(409);

    expect(refused.body).toEqual({ code: 'REMINDER_LIMIT_REACHED', context: { limit: LIMIT } });
    expect(await totalOf(a)).toBe(LIMIT);
    expect(await totalOf(b)).toBe(LIMIT);
  });

  it('BR-002-02: another account’s new reminders never count towards this one’s 24 hours', async () => {
    const [c, d] = (await app.signUpAll('c', 'd')) as [TestAccount, TestAccount];
    const reminders = app.harness.moduleRef.get<Model<unknown>>(getModelToken(ReminderEntity.name));
    // c reaches the day's limit with sent reminders, so the limit on scheduled ones does not answer
    for (let lead = 1; lead <= PER_DAY; lead++) {
      await create(c, lead).expect(201);
      await reminders.collection.updateMany({}, { $set: { state: 'SENT' } });
    }
    const refused = await create(c, 99).expect(409);
    expect(refused.body).toEqual({
      code: 'REMINDER_DAILY_LIMIT_REACHED',
      context: { limit: PER_DAY },
    });

    await create(d, 1).expect(201);
  });
});
