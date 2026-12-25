// Integration: reminder e-mails turned off (SPEC-008 BR-008-06; owner decision of 2026-12-22 on issue
// #8, frames F4a-F4d) against a real MongoDB, through the real API. What only the database settles:
// the preference and the cancellations commit together or not at all (ADR-006), a reminder already
// being sent is left to its delivery, and no reminder is created while the e-mails are off.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { NotificationPreferenceEntity } from '../../src/notifications/schemas/notification-preference.schema.js';
import { RemindersModule } from '../../src/reminders/reminders.module.js';
import { RemindersRepository } from '../../src/reminders/reminders.repository.js';
import { RemindersScheduler } from '../../src/reminders/reminders.scheduler.js';
import { ReminderEntity } from '../../src/reminders/schemas/reminder.schema.js';
import { UserEntity } from '../../src/users/schemas/user.schema.js';
import { AUTH_TEST_START } from '../support/auth-test-app.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from '../isolation/support/isolation-app.js';

const CODE = 'OFF0001';
const DATE = new Date('2099-03-09T13:00:00.000Z'); // 10h00 Brasília
const DAY = 1440;
const MIN = 60_000;
const at = (minutes: number) => new Date(AUTH_TEST_START.getTime() + minutes * MIN);

describe('reminder e-mails off (integration)', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let reminders: Model<ReminderEntity>;
  let preferences: Model<NotificationPreferenceEntity>;
  let auctionId: Types.ObjectId;
  let users: Model<UserEntity>;
  let counter = 0;

  const mail = () => app.harness.mailbox.reminderEmails;
  const run = () => app.harness.moduleRef.get(RemindersScheduler).processReminders();
  const stored = (id: Types.ObjectId) => reminders.findById(id).lean();
  const account = () => app.signUp(`conta-${(counter += 1)}`);

  async function seed(
    who: TestAccount,
    options: { state?: string; sendAt?: Date; leadMinutes?: number } = {},
  ): Promise<Types.ObjectId> {
    counter += 1;
    const row = await reminders.collection.insertOne({
      userId: new Types.ObjectId(who.id),
      auction: auctionId,
      auctionCode: CODE,
      roundLabel: '2º Leilão',
      dateAt: DATE,
      leadMinutes: options.leadMinutes ?? DAY + counter,
      sendAt: options.sendAt ?? new Date('2099-03-08T13:00:00.000Z'),
      state: options.state ?? 'SCHEDULED',
      cancelReason: null,
      sentAt: null,
      attempts: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);
    return row.insertedId;
  }

  const set = (who: TestAccount, enabled: boolean, eventType = 'PROPERTY_DATE_REMINDER') =>
    app
      .as(who)
      .put('/api/notifications/preferences')
      .send({ preferences: [{ eventType, channel: 'EMAIL', enabled }] });
  const storedChoice = (who: TestAccount) =>
    preferences.collection.findOne({
      userId: new Types.ObjectId(who.id),
      eventType: 'PROPERTY_DATE_REMINDER',
    });
  const create = (who: TestAccount) =>
    app
      .as(who)
      .post('/api/reminders')
      .send({ auctionCode: CODE, roundLabel: '2º Leilão', leadMinutes: DAY });

  beforeAll(async () => {
    app = await createIsolationApp(db, [AuctionsModule, RemindersModule], {
      REMINDERS_ENABLED: 'true',
    });
    const get = <T>(name: string) => app.harness.moduleRef.get<Model<T>>(getModelToken(name));
    reminders = get<ReminderEntity>(ReminderEntity.name);
    preferences = get<NotificationPreferenceEntity>(NotificationPreferenceEntity.name);
    users = get<UserEntity>(UserEntity.name);
    await Promise.all([waitForIndexes(reminders), waitForIndexes(preferences)]);
    const auctions = get<AuctionEntity>(AuctionEntity.name);
    auctionId = (
      await auctions.collection.insertOne({
        code: CODE,
        available: true,
        rounds: [{ label: '2º Leilão', date: DATE, minimumPrice: null }],
        updatedAt: new Date('2999-01-01T00:00:00.000Z'),
      } as never)
    ).insertedId;
  });

  beforeEach(async () => {
    app.harness.clock.set(AUTH_TEST_START);
    await reminders.deleteMany({});
    app.harness.mailbox.failFor.clear();
    mail().length = 0;
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    await app.close();
  });

  it('turning them off cancels every scheduled reminder at once, with the reason, and answers how many', async () => {
    const ana = await account();
    const scheduled = [await seed(ana), await seed(ana), await seed(ana)];
    const sent = await seed(ana, { state: 'SENT' });
    const failed = await seed(ana, { state: 'FAILED' });

    const answer = await set(ana, false).expect(200);

    expect(answer.body).toMatchObject({ cancelledReminders: 3 });
    for (const id of scheduled) {
      expect(await stored(id)).toMatchObject({
        state: 'CANCELLED',
        cancelReason: 'REMINDER_EMAILS_OFF',
      });
    }
    expect(await stored(sent)).toMatchObject({ state: 'SENT', cancelReason: null });
    expect(await stored(failed)).toMatchObject({ state: 'FAILED', cancelReason: null });
    expect(await storedChoice(ana)).toMatchObject({ enabled: false });
  });

  it('turning another notice off, or reminders on again, cancels and restores nothing', async () => {
    const bia = await account();
    const id = await seed(bia);

    expect((await set(bia, false, 'FOLLOWED_PROPERTY_CHANGE').expect(200)).body).toMatchObject({
      cancelledReminders: 0,
    });
    expect(await stored(id)).toMatchObject({ state: 'SCHEDULED' });

    await set(bia, false).expect(200);
    expect((await set(bia, true).expect(200)).body).toMatchObject({ cancelledReminders: 0 });
    expect(await stored(id)).toMatchObject({
      state: 'CANCELLED',
      cancelReason: 'REMINDER_EMAILS_OFF',
    });
    expect((await set(bia, false).expect(200)).body).toMatchObject({ cancelledReminders: 0 });
  });

  it('ADR-006: when the cancellation fails after writing, neither the preference nor any reminder changes', async () => {
    const caio = await account();
    const id = await seed(caio);
    const repository = app.harness.moduleRef.get(RemindersRepository);
    const original = repository.cancelScheduledForEmailsOff.bind(repository);
    vi.spyOn(repository, 'cancelScheduledForEmailsOff').mockImplementation(async (...args) => {
      expect(await original(...args)).toBe(1); // written inside the transaction, then lost
      throw new Error('cancel failed');
    });

    await set(caio, false).expect(500);

    expect(await stored(id)).toMatchObject({ state: 'SCHEDULED', cancelReason: null });
    expect(await storedChoice(caio)).toBeNull();
  });

  it('a reminder already being sent is neither cancelled nor counted: its delivery ends it', async () => {
    const dina = await account();
    const sending = await seed(dina, { sendAt: at(-1) });
    const later = await seed(dina);
    const send = app.harness.mailbox.sendReminderEmail.bind(app.harness.mailbox);
    let answer: unknown;
    vi.spyOn(app.harness.mailbox, 'sendReminderEmail').mockImplementationOnce(async (...args) => {
      expect((await app.as(dina).get('/api/reminders/scheduled/count').expect(200)).body).toEqual({
        count: 1,
      });
      answer = (await set(dina, false).expect(200)).body;
      return send(...args);
    });

    await run();

    expect(answer).toMatchObject({ cancelledReminders: 1 });
    expect(mail()).toHaveLength(1);
    expect(await stored(sending)).toMatchObject({ state: 'SENT', cancelReason: null });
    expect(await stored(later)).toMatchObject({ state: 'CANCELLED' });
  });

  it('a send that fails after they were turned off is not tried again: cancelled with the reason', async () => {
    const edu = await account();
    const id = await seed(edu, { sendAt: at(-1) });
    vi.spyOn(app.harness.mailbox, 'sendReminderEmail').mockImplementationOnce(async () => {
      await set(edu, false).expect(200);
      throw new Error('provider down');
    });
    await run();
    expect(await stored(id)).toMatchObject({ state: 'SCHEDULED', attempts: 1 });

    app.harness.clock.set(at(2));
    await run();

    expect(mail()).toHaveLength(0);
    expect(await stored(id)).toMatchObject({
      state: 'CANCELLED',
      cancelReason: 'REMINDER_EMAILS_OFF',
    });
  });

  it('turned off between the claim and the send: the send-time check cancels it, nothing leaves', async () => {
    const fabi = await account();
    const id = await seed(fabi, { sendAt: at(-1) });
    const repository = app.harness.moduleRef.get(RemindersRepository);
    const claim = repository.claimDueAcrossAccounts.bind(repository);
    vi.spyOn(repository, 'claimDueAcrossAccounts').mockImplementationOnce(async (...args) => {
      const claimed = await claim(...args);
      await set(fabi, false).expect(200);
      return claimed;
    });

    await run();

    expect(mail()).toHaveLength(0);
    expect(await stored(id)).toMatchObject({
      state: 'CANCELLED',
      cancelReason: 'REMINDER_EMAILS_OFF',
    });
  });

  it('creating a reminder while they are off is refused (REMINDER_EMAILS_OFF) and saves nothing; on again, it is created', async () => {
    const gil = await account();
    await set(gil, false).expect(200);

    const refused = await create(gil).expect(409);
    expect(refused.body).toEqual({ code: 'REMINDER_EMAILS_OFF', context: {} });
    expect(await reminders.countDocuments({})).toBe(0);

    await set(gil, true).expect(200);
    await create(gil).expect(201);
  });

  it('an existing reminder’s lead time can still be changed while they are off (frame F4d)', async () => {
    const hana = await account();
    const id = await seed(hana);
    // off without the preference route: a reminder left scheduled by an earlier release
    await preferences.collection.insertOne({
      userId: new Types.ObjectId(hana.id),
      eventType: 'PROPERTY_DATE_REMINDER',
      channel: 'EMAIL',
      enabled: false,
    });

    await app.as(hana).patch(`/api/reminders/${id}`).send({ leadMinutes: 60 }).expect(200);
  });

  it('the count is of scheduled reminders only, and an account with an unconfirmed e-mail can read it', async () => {
    const ivo = await account();
    await seed(ivo);
    await seed(ivo, { state: 'SENT' });
    await seed(ivo, { state: 'CANCELLED' });
    await users.updateOne({ _id: ivo.id }, { $set: { emailVerified: false } });

    await app.as(ivo).get('/api/reminders/scheduled/count').expect(200, { count: 1 });
    expect((await set(ivo, false).expect(200)).body).toMatchObject({ cancelledReminders: 1 });
  });
});
