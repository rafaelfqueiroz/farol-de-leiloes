// Integration: reminder delivery and date sync against a real MongoDB (Testcontainers, TESTING §2),
// SPEC-007 BR-007-17..21, SPEC-008 BR-008-09, BR-008-32, issues #147 and #157. What only the
// database settles: the atomic claim of two runs at once, a conditional write against a racing edit,
// a lease that expires, the due window that a deferred reminder must not crowd, and the date sync
// run by the daily update's signal.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { DailyUpdateBus } from '../../src/auctions/import-runs/daily-update-bus.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { NotificationPreferenceEntity } from '../../src/notifications/schemas/notification-preference.schema.js';
import { RemindersModule } from '../../src/reminders/reminders.module.js';
import { RemindersRepository } from '../../src/reminders/reminders.repository.js';
import { RemindersScheduler } from '../../src/reminders/reminders.scheduler.js';
import { RemindersService } from '../../src/reminders/reminders.service.js';
import { ReminderEntity } from '../../src/reminders/schemas/reminder.schema.js';
import { NotificationLog } from '../../src/reminders/schemas/notification-log.schema.js';
import { UserEntity } from '../../src/users/schemas/user.schema.js';
import { PropertyChangeEntity } from '../../src/auctions/changes/property-change.schema.js';
import { MAIL_WAIT_EXCEEDED, TemporaryMailError } from '../../src/email/mailer.js';
import { AUTH_TEST_START } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from '../isolation/support/isolation-app.js';

const DAY = 1440;
const MIN = 60_000;
const iso = (text: string) => new Date(text);
// 2099-03-09 10h00 Brasília is 13:00Z (UTC-3 all year).
const MAR_09 = iso('2099-03-09T13:00:00.000Z');
const MAR_16 = iso('2099-03-16T13:00:00.000Z');

describe('reminder delivery and date sync (integration)', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let reminders: Model<ReminderEntity>;
  let auctions: Model<AuctionEntity>;
  let users: Model<UserEntity>;
  let changes: Model<PropertyChangeEntity>;
  let counter = 0;

  const scheduler = () => app.harness.moduleRef.get(RemindersScheduler);
  const mail = () => app.harness.mailbox.reminderEmails;
  const mailsTo = (account: TestAccount) => mail().filter((sent) => sent.email === account.email);
  const stored = (id: unknown) => reminders.findById(id).lean();

  /** A property of its own (no spec shares one), returning its code. */
  async function property(
    rounds: Array<{ label: string; date: Date | null }>,
    available = true,
  ): Promise<string> {
    counter += 1;
    const code = `DLV${String(counter).padStart(4, '0')}`;
    await auctions.collection.insertOne({
      code,
      available,
      rounds: rounds.map((round) => ({ ...round, minimumPrice: null })),
      updatedAt: new Date('2999-01-01T00:00:00.000Z'),
    } as never);
    return code;
  }

  /** A SCHEDULED reminder as the API writes it (BR-007-17), whatever the clock says. */
  async function seed(
    account: TestAccount,
    code: string,
    options: {
      roundLabel?: string | null;
      dateAt?: Date | null;
      leadMinutes?: number | null;
      sendAt: Date;
      extra?: Record<string, unknown>;
    },
  ): Promise<Types.ObjectId> {
    const auction = await auctions.findOne({ code }).lean();
    const roundLabel = options.roundLabel === undefined ? '2º Leilão' : options.roundLabel;
    const row = await reminders.collection.insertOne({
      userId: new Types.ObjectId(account.id),
      auction: auction?._id,
      auctionCode: code,
      roundLabel,
      dateAt: options.dateAt === undefined ? MAR_09 : options.dateAt,
      leadMinutes: options.leadMinutes === undefined ? DAY : options.leadMinutes,
      sendAt: options.sendAt,
      state: 'SCHEDULED',
      cancelReason: null,
      sentAt: null,
      attempts: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...options.extra,
    } as never);
    return row.insertedId;
  }

  const run = () => scheduler().processReminders();
  const setNow = (when: Date) => app.harness.clock.set(when);
  const emitDailyUpdate = async (codes: Array<{ code: string; type: string }>) => {
    const importRunId = new Types.ObjectId();
    await changes.collection.insertMany(
      codes.map(({ code, type }) => ({
        propertyCode: code,
        importRunId,
        source: 'DETAILS',
        type,
        relevant: true,
        field: 'roundDates',
        oldValue: null,
        newValue: null,
        createdAt: new Date(),
      })) as never,
    );
    await app.harness.moduleRef.get(DailyUpdateBus).emit({
      importRunId: importRunId.toHexString(),
      brasiliaDate: '2099-03-09',
    });
  };

  beforeAll(async () => {
    app = await createIsolationApp(db, [AuctionsModule, RemindersModule], {
      REMINDERS_ENABLED: 'true',
      REMINDERS_MAX_ATTEMPTS: '3',
    });
    const get = <T>(name: string) => app.harness.moduleRef.get<Model<T>>(getModelToken(name));
    reminders = get<ReminderEntity>(ReminderEntity.name);
    auctions = get<AuctionEntity>(AuctionEntity.name);
    users = get<UserEntity>(UserEntity.name);
    changes = get<PropertyChangeEntity>(PropertyChangeEntity.name);
    await reminders.init();
  });

  beforeEach(async () => {
    setNow(AUTH_TEST_START);
    await reminders.deleteMany({});
    app.harness.mailbox.failFor.clear();
    mail().length = 0;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('the claim before the send (#157)', () => {
    it('two runs at once send ONE e-mail and mark ONE SENT', async () => {
      const ana = await app.signUp('ana');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(ana, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });

      await Promise.all([run(), run(), run()]);

      expect(mailsTo(ana)).toHaveLength(1);
      expect(await stored(id)).toMatchObject({
        state: 'SENT',
        attempts: 1,
        claimToken: null,
        leaseUntil: null,
      });
      // AR-28 contract: nothing writes the previous release's fields back
      for (const legacy of ['status', 'scheduledAt', 'channel']) {
        expect(await stored(id)).not.toHaveProperty(legacy);
      }
    });

    it('a PATCH or DELETE while the reminder is claimed is refused, and the send is not undone', async () => {
      const bia = await app.signUp('bia');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(bia, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });
      const answers: number[] = [];
      const send = app.harness.mailbox.sendReminderEmail.bind(app.harness.mailbox);
      vi.spyOn(app.harness.mailbox, 'sendReminderEmail').mockImplementationOnce(async (...args) => {
        answers.push(
          (await app.as(bia).patch(`/api/reminders/${id}`).send({ leadMinutes: 5 })).status,
          (await app.as(bia).delete(`/api/reminders/${id}`)).status,
        );
        return send(...args);
      });

      await run();

      expect(answers).toEqual([409, 409]); // REMINDER_ALREADY_SENT: it is being sent (BR-007-20)
      expect(mailsTo(bia)).toHaveLength(1);
      expect(await stored(id)).toMatchObject({ state: 'SENT', leadMinutes: DAY });
    });

    it('a PATCH BEFORE the claim is the one used: the new send time is ahead, nothing is sent', async () => {
      const caio = await app.signUp('caio');
      const date = new Date(AUTH_TEST_START.getTime() + 2 * DAY * MIN);
      const code = await property([{ label: '2º Leilão', date }]);
      const id = await seed(caio, code, {
        dateAt: date,
        leadMinutes: 2 * DAY,
        sendAt: AUTH_TEST_START, // due now
      });
      await app.as(caio).patch(`/api/reminders/${id}`).send({ leadMinutes: 60 }).expect(200);

      await run();

      expect(mailsTo(caio)).toEqual([]);
      expect(await stored(id)).toMatchObject({ state: 'SCHEDULED', leadMinutes: 60 });
    });

    it('an expired lease is taken over and the reminder sent; a live lease is left alone', async () => {
      const dina = await app.signUp('dina');
      const edu = await app.signUp('edu');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const due = new Date(AUTH_TEST_START.getTime() - 20 * MIN);
      const dead = await seed(dina, code, {
        sendAt: due,
        extra: {
          state: 'SENDING',
          claimToken: 'dead-sender',
          leaseUntil: new Date(AUTH_TEST_START.getTime() - MIN),
          attempts: 1,
        },
      });
      const live = await seed(edu, code, {
        sendAt: due,
        extra: {
          state: 'SENDING',
          claimToken: 'live-sender',
          leaseUntil: new Date(AUTH_TEST_START.getTime() + 5 * MIN),
          attempts: 1,
        },
      });

      await run();

      expect(mailsTo(dina)).toHaveLength(1);
      expect(await stored(dead)).toMatchObject({ state: 'SENT', attempts: 2 });
      expect(mailsTo(edu)).toEqual([]);
      expect(await stored(live)).toMatchObject({ state: 'SENDING', claimToken: 'live-sender' });
    });
  });

  describe('the drain of one run (BR-008-30)', () => {
    it('sends a backlog larger than one batch in ONE run, oldest first; overlapping runs still send each once', async () => {
      const tess = await app.signUp('tess-backlog');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      for (let index = 0; index < 120; index++) {
        await seed(tess, code, {
          leadMinutes: DAY + index,
          sendAt: new Date(AUTH_TEST_START.getTime() - (200 - index) * MIN),
        });
      }

      await Promise.all([run(), run()]);

      expect(mailsTo(tess)).toHaveLength(120);
      expect(await reminders.collection.countDocuments({ state: 'SENT', attempts: 1 })).toBe(120);
    });

    it('reads on after the last one by send time AND id: reminders due at the same instant are each read once', async () => {
      const wes = await app.signUp('wes-tie');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const sendAt = new Date(AUTH_TEST_START.getTime() - MIN);
      const ids: string[] = [];
      for (let index = 0; index < 3; index++) {
        ids.push(String(await seed(wes, code, { leadMinutes: DAY + index, sendAt })));
      }
      ids.sort(); // the order of the read: sendAt, then _id
      const repository = app.harness.moduleRef.get(RemindersRepository);

      const first = await repository.findDueAcrossAccounts(AUTH_TEST_START, 2);
      const last = first[first.length - 1];
      if (!last) throw new Error('nothing was read');
      const second = await repository.findDueAcrossAccounts(AUTH_TEST_START, 2, {
        sendAt: last.sendAt,
        _id: last._id,
      });

      expect(first.map((reminder) => String(reminder._id))).toEqual(ids.slice(0, 2));
      expect(second.map((reminder) => String(reminder._id))).toEqual(ids.slice(2));
    });

    it('a failed send does not come back in the same run, and the ones behind it are still sent', async () => {
      const uma = await app.signUp('uma-down');
      const vic = await app.signUp('vic-behind');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      for (let index = 0; index < 50; index++) {
        await seed(uma, code, {
          leadMinutes: DAY + index,
          sendAt: new Date(AUTH_TEST_START.getTime() - (200 - index) * MIN),
        });
      }
      const behind = await seed(vic, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });
      app.harness.mailbox.failFor.add(uma.email);

      await run();

      expect(await stored(behind)).toMatchObject({ state: 'SENT' });
      expect(await reminders.collection.countDocuments({ state: 'SCHEDULED', attempts: 1 })).toBe(
        50,
      );
    });
  });

  describe('retries (BR-008-32)', () => {
    it('BR-008-30: a provider that is down is retried after 2 and then 8 minutes, and the reminder FAILS at the cap', async () => {
      const fabi = await app.signUp('fabi');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(fabi, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });
      app.harness.mailbox.failFor.add(fabi.email);
      const at = (minutes: number) => new Date(AUTH_TEST_START.getTime() + minutes * MIN);

      await run();
      expect(await stored(id)).toMatchObject({
        state: 'SCHEDULED',
        attempts: 1,
        nextAttemptAt: at(2),
      });
      setNow(at(1));
      await run(); // not yet: nothing is tried
      expect(await stored(id)).toMatchObject({ attempts: 1 });
      setNow(at(2));
      await run();
      expect(await stored(id)).toMatchObject({
        state: 'SCHEDULED',
        attempts: 2,
        nextAttemptAt: at(10),
      });
      setNow(at(9));
      await run();
      expect(await stored(id)).toMatchObject({ attempts: 2 });
      setNow(at(10));
      await run();
      expect(await stored(id)).toMatchObject({
        state: 'FAILED',
        attempts: 3,
        claimToken: null,
      });
      setNow(at(30));
      await run(); // over: nothing more is tried
      expect(await stored(id)).toMatchObject({ state: 'FAILED', attempts: 3 });
      expect(mailsTo(fabi)).toEqual([]);
    });

    it('SPEC-008 BR-008-33: the delivery log keeps the message id the sender answered with', async () => {
      const hugo = await app.signUp('hugo-id');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(hugo, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });
      const logs = app.harness.moduleRef.get<Model<NotificationLog>>(
        getModelToken(NotificationLog.name),
      );
      app.harness.mailbox.senderMessageId = 'mensagem-ficticia-9';
      try {
        await run();
      } finally {
        app.harness.mailbox.senderMessageId = undefined;
      }

      const rows = await logs.collection
        .find({ reminderId: new Types.ObjectId(String(id)) })
        .toArray();
      expect(rows.map((row) => row['senderMessageId'])).toEqual(['mensagem-ficticia-9']);
    });

    it('a reminder waiting for the send rate keeps its attempt, until it may wait no longer', async () => {
      const ines = await app.signUp('ines-rate');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const sendAt = new Date(AUTH_TEST_START.getTime() - MIN);
      const id = await seed(ines, code, {
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt,
      });
      const logs = app.harness.moduleRef.get<Model<NotificationLog>>(
        getModelToken(NotificationLog.name),
      );
      const rows = () =>
        logs.collection.find({ reminderId: new Types.ObjectId(String(id)) }).toArray();
      vi.spyOn(app.harness.mailbox, 'sendReminderEmail').mockRejectedValue(
        new TemporaryMailError(MAIL_WAIT_EXCEEDED),
      );

      for (let cycle = 0; cycle < 4; cycle += 1) await run(); // more than the cap of 3

      expect(await stored(id)).toMatchObject({
        state: 'SCHEDULED',
        attempts: 0,
        claimToken: null,
      });
      expect(await rows()).toEqual([]);

      setNow(new Date(sendAt.getTime() + DAY * MIN)); // 24 hours after its time
      await run();

      expect(await stored(id)).toMatchObject({ state: 'SCHEDULED', attempts: 1 });
      expect((await rows()).map((row) => row['errorMessage'])).toEqual([MAIL_WAIT_EXCEEDED]);
      vi.restoreAllMocks();
    });

    it('a provider that comes back is served on the retry', async () => {
      const gil = await app.signUp('gil');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(gil, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });
      app.harness.mailbox.failFor.add(gil.email);
      await run();
      app.harness.mailbox.failFor.clear();
      setNow(new Date(AUTH_TEST_START.getTime() + 2 * MIN));

      await run();

      expect(mailsTo(gil)).toHaveLength(1);
      expect(await stored(id)).toMatchObject({ state: 'SENT', attempts: 2 });
    });
  });

  describe('delivery-time checks (TS-18, #147)', () => {
    it('SPEC-008 BR-008-06: reminder e-mails off when the send time comes: CANCELLED (REMINDER_EMAILS_OFF), no e-mail, listed with the reason', async () => {
      const mia = await app.signUp('mia-off');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(mia, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });
      // the stored choice itself: a reminder can be left scheduled by an earlier release, so the
      // send-time check must not depend on the preference route having cancelled it
      await app.harness.moduleRef
        .get<Model<unknown>>(getModelToken(NotificationPreferenceEntity.name))
        .collection.insertOne({
          userId: new Types.ObjectId(mia.id),
          eventType: 'PROPERTY_DATE_REMINDER',
          channel: 'EMAIL',
          enabled: false,
        });

      await run();

      expect(mailsTo(mia)).toEqual([]);
      expect(await stored(id)).toMatchObject({
        state: 'CANCELLED',
        cancelReason: 'REMINDER_EMAILS_OFF',
        attempts: 0,
        claimToken: null,
      });
      const list = await app.as(mia).get('/api/reminders').expect(200);
      expect((list.body as { items: unknown[] }).items).toEqual([
        expect.objectContaining({ state: 'CANCELLED', cancelReason: 'REMINDER_EMAILS_OFF' }),
      ]);
    });

    it('an account deactivated before delivery gets nothing; the reminder is CANCELLED', async () => {
      const hana = await app.signUp('hana');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(hana, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });
      await users.updateOne({ _id: hana.id }, { $set: { status: 'deactivated' } });

      await run();

      expect(mailsTo(hana)).toEqual([]);
      expect(await stored(id)).toMatchObject({ state: 'CANCELLED' });
    });

    it('BR-009-17: a reactivation that lands right after the claim cancels the due reminder; nothing is sent late', async () => {
      const kai = await app.signUp('kai');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(kai, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });
      await users.updateOne({ _id: kai.id }, { $set: { status: 'deactivated' } });
      const repository = app.harness.moduleRef.get(RemindersRepository);
      const original = repository.claimDueAcrossAccounts.bind(repository);
      vi.spyOn(repository, 'claimDueAcrossAccounts').mockImplementationOnce(async (...args) => {
        const claimed = await original(...args);
        // The reactivation, in its own order: due reminders cancelled, then the account active.
        await app.harness.moduleRef.get(RemindersService).cancelDueOfAccount(kai.id);
        await users.updateOne({ _id: kai.id }, { $set: { status: 'active' } });
        return claimed;
      });

      await run();

      expect(mailsTo(kai)).toEqual([]);
      expect(await stored(id)).toMatchObject({ state: 'CANCELLED' });
    });

    it('AR-15: a claimed reminder holds its place; released after a temporary failure it ends SCHEDULED, never cancelled', async () => {
      const lea = await app.signUp('lea');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(lea, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });
      const attempts: number[] = [];
      vi.spyOn(app.harness.mailbox, 'sendReminderEmail').mockImplementationOnce(async () => {
        // while the claim is held, an identical reminder cannot be created
        attempts.push(
          (
            await app
              .as(lea)
              .post('/api/reminders')
              .send({ auctionCode: code, roundLabel: '2º Leilão', leadMinutes: DAY })
          ).status,
        );
        throw new Error('provider down');
      });

      await run();
      vi.restoreAllMocks();

      expect(attempts).toEqual([409]);
      expect(await stored(id)).toMatchObject({
        state: 'SCHEDULED',
        claimToken: null,
        leaseUntil: null,
      });
      expect(await stored(id)).not.toHaveProperty('cancelReason', 'DUPLICATE');
      expect(await reminders.countDocuments({ auctionCode: code })).toBe(1);
    });

    it('an unconfirmed owner is not mailed: deferred an hour, and failed once the date has passed', async () => {
      const ivo = await app.signUp('ivo');
      await users.updateOne({ _id: ivo.id }, { $set: { emailVerified: false } });
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const sendAt = new Date(AUTH_TEST_START.getTime() - MIN);
      const id = await seed(ivo, code, { sendAt });

      await run();
      expect(mailsTo(ivo)).toEqual([]);
      expect(await stored(id)).toMatchObject({
        state: 'SCHEDULED',
        attempts: 0, // nothing was sent: no attempt used
        nextAttemptAt: new Date(AUTH_TEST_START.getTime() + 60 * MIN),
      });

      await run(); // still deferred: not even claimed
      expect((await stored(id))?.nextAttemptAt).toEqual(
        new Date(AUTH_TEST_START.getTime() + 60 * MIN),
      );

      setNow(new Date(AUTH_TEST_START.getTime() + 61 * MIN)); // looked at again, still ahead
      await run();
      expect(await stored(id)).toMatchObject({ state: 'SCHEDULED' });

      // the owner confirms: it is sent on the next look
      await users.updateOne({ _id: ivo.id }, { $set: { emailVerified: true } });
      setNow(new Date(AUTH_TEST_START.getTime() + 125 * MIN));
      await run();
      expect(mailsTo(ivo)).toHaveLength(1);
      expect(await stored(id)).toMatchObject({ state: 'SENT' });
    });

    it('an unconfirmed owner whose property date passes is FAILED, never mailed', async () => {
      const jade = await app.signUp('jade');
      await users.updateOne({ _id: jade.id }, { $set: { emailVerified: false } });
      const date = new Date(AUTH_TEST_START.getTime() + 3 * 60 * MIN);
      const code = await property([{ label: '2º Leilão', date }]);
      const id = await seed(jade, code, {
        dateAt: date,
        leadMinutes: 150,
        sendAt: new Date(date.getTime() - 150 * MIN),
      });

      await run();
      expect(await stored(id)).toMatchObject({ state: 'SCHEDULED' });
      setNow(new Date(date.getTime() + MIN));
      await run();

      expect(mailsTo(jade)).toEqual([]);
      expect(await stored(id)).toMatchObject({ state: 'FAILED' });
    });

    it('P3-3: a confirmed owner behind 50 deferred unconfirmed reminders is still served', async () => {
      const lia = await app.signUp('lia');
      await users.updateOne({ _id: lia.id }, { $set: { emailVerified: false } });
      const mo = await app.signUp('mo');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      for (let index = 0; index < 55; index++) {
        // older than mo's: they fill the oldest-first batch of 50
        await seed(lia, code, {
          leadMinutes: DAY + index,
          sendAt: new Date(AUTH_TEST_START.getTime() - (200 - index) * MIN),
        });
      }
      const mine = await seed(mo, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });

      await run(); // defers lia's 55 and reads on to mo's, in the same run

      expect(mailsTo(mo)).toHaveLength(1);
      expect(await stored(mine)).toMatchObject({ state: 'SENT' });
      expect(mailsTo(lia)).toEqual([]);
    });

    it('AC: a property that became unavailable is CANCELLED (PROPERTY_UNAVAILABLE) and no e-mail is sent', async () => {
      const nina = await app.signUp('nina');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }], false);
      const id = await seed(nina, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });

      await run();

      expect(mailsTo(nina)).toEqual([]);
      expect(await stored(id)).toMatchObject({
        state: 'CANCELLED',
        cancelReason: 'PROPERTY_UNAVAILABLE',
      });
    });

    it('a round that vanished is CANCELLED (DATE_REMOVED) at delivery', async () => {
      const otto = await app.signUp('otto');
      const code = await property([{ label: '1º Leilão', date: MAR_09 }]);
      const id = await seed(otto, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });

      await run();

      expect(mailsTo(otto)).toEqual([]);
      expect(await stored(id)).toMatchObject({ state: 'CANCELLED', cancelReason: 'DATE_REMOVED' });
    });

    it('a date moved ahead since the reminder was made is rescheduled with the same lead, not sent', async () => {
      const pia = await app.signUp('pia');
      const code = await property([{ label: '2º Leilão', date: MAR_16 }]);
      const id = await seed(pia, code, { sendAt: new Date(AUTH_TEST_START.getTime() - MIN) });

      await run();

      expect(mailsTo(pia)).toEqual([]);
      const row = await stored(id);
      expect(row).toMatchObject({ state: 'SCHEDULED', attempts: 0 });
      expect(row?.dateAt).toEqual(MAR_16);
      expect(row?.sendAt).toEqual(iso('2099-03-15T13:00:00.000Z')); // 15/03 10h00 Brasília
    });

    it('a date moved so the send time is past but the date is ahead is sent now, for the new date', async () => {
      const rui = await app.signUp('rui');
      const code = await property([
        { label: '2º Leilão', date: new Date(AUTH_TEST_START.getTime() + 600 * MIN) },
      ]);
      const id = await seed(rui, code, {
        leadMinutes: 12 * 60,
        sendAt: new Date(AUTH_TEST_START.getTime() - MIN),
      });

      await run();

      expect(mailsTo(rui)).toHaveLength(1);
      expect(mailsTo(rui)[0]?.payload).toMatchObject({ round: { label: '2º Leilão' } });
      expect(mailsTo(rui)[0]?.payload.round?.dateAt).toEqual(
        new Date(AUTH_TEST_START.getTime() + 600 * MIN),
      );
      expect(await stored(id)).toMatchObject({ state: 'SENT' });
    });

    it('a date that has passed beyond the grace FAILS the reminder instead of sending a late one', async () => {
      const sol = await app.signUp('sol');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(sol, code, { sendAt: iso('2099-03-08T13:00:00.000Z') });
      setNow(iso('2099-03-09T15:00:00.000Z')); // two hours after the date

      await run();

      expect(mailsTo(sol)).toEqual([]);
      expect(await stored(id)).toMatchObject({ state: 'FAILED' });
    });

    it('a fixed-time legacy reminder (no round) is sent while the property is active', async () => {
      const tato = await app.signUp('tato');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(tato, code, {
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt: new Date(AUTH_TEST_START.getTime() - MIN),
      });

      await run();

      expect(mailsTo(tato)).toHaveLength(1);
      expect(await stored(id)).toMatchObject({ state: 'SENT' });
    });
  });

  describe('date sync on the daily update (BR-007-18, BR-007-19)', () => {
    it('AC: the 2nd round moves 09/03 -> 16/03 with a 1-day lead: sendAt 15/03 10h00 Brasília, still scheduled', async () => {
      const una = await app.signUp('una');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const created = await app
        .as(una)
        .post('/api/reminders')
        .send({ auctionCode: code, roundLabel: '2º Leilão', leadMinutes: DAY })
        .expect(201);
      const id = (created.body as { _id: string })._id;
      await auctions.updateOne({ code }, { $set: { 'rounds.0.date': MAR_16 } });

      await emitDailyUpdate([{ code, type: 'NEW_DATE' }]);

      const row = await stored(id);
      expect(row).toMatchObject({ state: 'SCHEDULED' });
      expect(row?.dateAt).toEqual(MAR_16);
      expect(row?.sendAt).toEqual(iso('2099-03-15T13:00:00.000Z'));
    });

    it('a lead-time edit made after the sync read the reminder is kept: sendAt stays dateAt - leadMinutes', async () => {
      const ada = await app.signUp('ada');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(ada, code, {
        leadMinutes: 60,
        sendAt: new Date(MAR_09.getTime() - 60 * MIN),
      });
      await auctions.updateOne({ code }, { $set: { 'rounds.0.date': MAR_16 } });
      const repository = app.harness.moduleRef.get(RemindersRepository);
      const original = repository.findScheduledOfPropertyAcrossAccounts.bind(repository);
      vi.spyOn(repository, 'findScheduledOfPropertyAcrossAccounts').mockImplementationOnce(
        async (...args) => {
          const page = await original(...args);
          await app.as(ada).patch(`/api/reminders/${id}`).send({ leadMinutes: 120 }).expect(200);
          return page;
        },
      );

      await emitDailyUpdate([{ code, type: 'NEW_DATE' }]);

      const row = await stored(id);
      expect(row?.leadMinutes).toBe(120);
      expect(row?.sendAt).toEqual(new Date((row?.dateAt as Date).getTime() - 120 * MIN));
    });

    it('the sync is idempotent: a second signal for the same changes writes nothing', async () => {
      const vera = await app.signUp('vera');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(vera, code, { sendAt: iso('2099-03-08T13:00:00.000Z') });
      await auctions.updateOne({ code }, { $set: { 'rounds.0.date': MAR_16 } });
      await emitDailyUpdate([{ code, type: 'NEW_DATE' }]);
      const first = await stored(id);

      await emitDailyUpdate([{ code, type: 'NEW_DATE' }]);

      expect(await stored(id)).toEqual(first);
    });

    it('moved so the send time is past but the date ahead: due now, and the next delivery run sends it', async () => {
      const wal = await app.signUp('wal');
      const code = await property([{ label: '2º Leilão', date: iso('2099-03-20T13:00:00.000Z') }]);
      const created = await app
        .as(wal)
        .post('/api/reminders')
        .send({ auctionCode: code, roundLabel: '2º Leilão', leadMinutes: 10 * DAY })
        .expect(201); // sendAt 10/03 13:00Z
      const id = (created.body as { _id: string })._id;
      setNow(iso('2099-03-09T12:00:00.000Z')); // before 10/03: not due yet
      await auctions.updateOne(
        { code },
        { $set: { 'rounds.0.date': iso('2099-03-14T13:00:00.000Z') } },
      );

      await emitDailyUpdate([{ code, type: 'NEW_DATE' }]);
      const synced = await stored(id);
      expect(synced).toMatchObject({ state: 'SCHEDULED' });
      expect(synced?.sendAt).toEqual(iso('2099-03-04T13:00:00.000Z')); // 04/03: already past, due
      await run();

      expect(mailsTo(wal)).toHaveLength(1);
      expect(mailsTo(wal)[0]?.payload.round?.dateAt).toEqual(iso('2099-03-14T13:00:00.000Z'));
      expect(await stored(id)).toMatchObject({ state: 'SENT' });
    });

    it('AC line 80: a property that became unavailable cancels its reminders (PROPERTY_UNAVAILABLE) and nothing is mailed later', async () => {
      const xia = await app.signUp('xia');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const id = await seed(xia, code, { sendAt: iso('2099-03-08T13:00:00.000Z') });
      await auctions.updateOne({ code }, { $set: { available: false } });

      await emitDailyUpdate([{ code, type: 'BECAME_UNAVAILABLE' }]);

      expect(await stored(id)).toMatchObject({
        state: 'CANCELLED',
        cancelReason: 'PROPERTY_UNAVAILABLE',
      });
      setNow(iso('2099-03-08T14:00:00.000Z'));
      await run();
      expect(mailsTo(xia)).toEqual([]);
    });

    it('a round that vanished or lost its date cancels with DATE_REMOVED', async () => {
      const yan = await app.signUp('yan');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const gone = await seed(yan, code, { sendAt: iso('2099-03-08T13:00:00.000Z') });
      const first = await seed(yan, code, {
        roundLabel: '1º Leilão',
        sendAt: iso('2099-03-08T13:00:00.000Z'),
      });
      await auctions.updateOne(
        { code },
        { $set: { rounds: [{ label: '2º Leilão', date: null, minimumPrice: null }] } },
      );

      await emitDailyUpdate([{ code, type: 'MODALITY_OR_ROUND_CHANGED' }]);

      expect(await stored(gone)).toMatchObject({
        state: 'CANCELLED',
        cancelReason: 'DATE_REMOVED',
      });
      expect(await stored(first)).toMatchObject({
        state: 'CANCELLED',
        cancelReason: 'DATE_REMOVED',
      });
    });

    it('leaves alone a reminder being sent, one already ended, a property with no change and an irrelevant change', async () => {
      const zeca = await app.signUp('zeca');
      const code = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const other = await property([{ label: '2º Leilão', date: MAR_09 }]);
      const sending = await seed(zeca, code, {
        sendAt: iso('2099-03-08T13:00:00.000Z'),
        extra: { state: 'SENDING', claimToken: 'x', leaseUntil: iso('2099-12-01T00:00:00.000Z') },
      });
      const sent = await seed(zeca, code, {
        leadMinutes: 60,
        sendAt: iso('2099-03-09T12:00:00.000Z'),
        extra: { state: 'SENT' },
      });
      const untouched = await seed(zeca, other, { sendAt: iso('2099-03-08T13:00:00.000Z') });
      await auctions.updateMany({}, { $set: { available: false } });

      await emitDailyUpdate([
        { code, type: 'BECAME_UNAVAILABLE' },
        { code: other, type: 'PRICE_DROPPED' }, // not a date change: not looked at
      ]);

      expect(await stored(sending)).toMatchObject({ state: 'SENDING' });
      expect(await stored(sent)).toMatchObject({ state: 'SENT' });
      expect(await stored(untouched)).toMatchObject({ state: 'SCHEDULED' });
    });
  });
});
