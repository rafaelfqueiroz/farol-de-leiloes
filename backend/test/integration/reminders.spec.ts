// Integration: reminders against a real MongoDB (Testcontainers, TESTING §2) through the real API
// and guards (SPEC-007 BR-007-13..22, AR-15, AR-28, AR-37). What only the database keeps when
// requests race: the unique index that refuses an identical scheduled reminder. What only the real
// stack shows: the legacy request shape the deployed UI sends, the scheduler delivering a due
// reminder by e-mail and writing the state and the legacy status together.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { RemindersModule } from '../../src/reminders/reminders.module.js';
import { RemindersScheduler } from '../../src/reminders/reminders.scheduler.js';
import { ReminderEntity } from '../../src/reminders/schemas/reminder.schema.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from '../isolation/support/isolation-app.js';

// The harness clock starts on 2099-01-15T12:00Z (AUTH_TEST_START). Brasília is UTC-3, so 10h00
// there is 13:00Z.
const CODE = 'REM0001';
const FIRST = '2099-02-01T13:00:00.000Z'; // 01/02/2099 10h00 Brasília
const SECOND = '2099-02-08T13:00:00.000Z'; // 08/02/2099 10h00 Brasília
const DAY = 1440;

interface ReminderBody {
  _id: string;
  auctionCode: string;
  roundLabel: string | null;
  dateAt: string | null;
  leadMinutes: number | null;
  sendAt: string;
  state: string;
  cancelReason: string | null;
  sentAt: string | null;
  channel: string;
  scheduledAt: string;
  status: string;
}

describe('reminders (integration)', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let reminders: Model<ReminderEntity>;
  let auctions: Model<AuctionEntity>;

  const newShape = (leadMinutes: number, roundLabel = '2º Leilão', code = CODE) => ({
    auctionCode: code,
    roundLabel,
    leadMinutes,
  });
  const post = (who: TestAccount, body: object) => app.as(who).post('/api/reminders').send(body);
  const read = async (who: TestAccount, id: string) =>
    (await app.as(who).get(`/api/reminders/${id}`).expect(200)).body as ReminderBody;
  const stored = (id: string) => reminders.findById(id).lean();

  beforeAll(async () => {
    app = await createIsolationApp(db, [AuctionsModule, RemindersModule], {
      REMINDERS_ENABLED: 'true', // the scheduler runs only when a test calls it: no cron here
    });
    reminders = app.harness.moduleRef.get<Model<ReminderEntity>>(
      getModelToken(ReminderEntity.name),
    );
    auctions = app.harness.moduleRef.get<Model<AuctionEntity>>(getModelToken(AuctionEntity.name));
    await reminders.init(); // the partial unique index is what these tests are about
    await auctions.collection.insertMany([
      {
        code: CODE,
        available: true,
        rounds: [
          { label: '1º Leilão', minimumPrice: null, date: new Date(FIRST) },
          { label: '2º Leilão', minimumPrice: null, date: new Date(SECOND) },
        ],
        updatedAt: new Date('2999-01-01T00:00:00.000Z'),
      },
      {
        code: 'REM_OFF',
        available: false,
        rounds: [{ label: '1º Leilão', minimumPrice: null, date: new Date(FIRST) }],
        updatedAt: new Date('2999-01-01T00:00:00.000Z'),
      },
      {
        code: 'REM_OPEN',
        available: true,
        rounds: [{ label: 'Venda Direta', minimumPrice: null, date: null }],
        updatedAt: new Date('2999-01-01T00:00:00.000Z'),
      },
    ] as never);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('creating (BR-007-13..16)', () => {
    it('AC: the 2nd round on 08/02 10h00 with a 1-day lead is sent on 07/02 at 10h00 Brasília', async () => {
      const [ana] = await app.signUpAll('ana');

      const created = await post(ana as TestAccount, newShape(DAY)).expect(201);

      expect(created.body).toMatchObject({
        auctionCode: CODE,
        roundLabel: '2º Leilão',
        dateAt: SECOND,
        leadMinutes: DAY,
        sendAt: '2099-02-07T13:00:00.000Z',
        state: 'SCHEDULED',
        cancelReason: null,
        sentAt: null,
        // AR-28: the legacy fields, in sync, for the previous release
        channel: 'EMAIL',
        scheduledAt: '2099-02-07T13:00:00.000Z',
        status: 'PENDING',
      });
      const row = await stored((created.body as ReminderBody)._id);
      expect(row).toMatchObject({
        state: 'SCHEDULED',
        status: 'PENDING',
        channel: 'EMAIL',
        attempts: 0,
      });
    });

    it('AC: a lead of zero is the date itself, and no rounding to 15 minutes happens', async () => {
      const [bia] = await app.signUpAll('bia');

      const zero = await post(bia as TestAccount, newShape(0)).expect(201);
      const odd = await post(bia as TestAccount, newShape(37)).expect(201);

      expect((zero.body as ReminderBody).sendAt).toBe(SECOND);
      expect((odd.body as ReminderBody).sendAt).toBe('2099-02-08T12:23:00.000Z');
    });

    it('AC: the 1st and the 2nd round of one property are both accepted; an identical one is 409', async () => {
      const [caio] = (await app.signUpAll('caio')) as [TestAccount];

      await post(caio, newShape(DAY, '1º Leilão')).expect(201);
      await post(caio, newShape(DAY, '2º Leilão')).expect(201);
      await post(caio, newShape(60, '2º Leilão')).expect(201); // another lead time
      const again = await post(caio, newShape(DAY, '2º Leilão')).expect(409);

      expect(again.body).toEqual({ code: 'REMINDER_DUPLICATE', context: {} });
      expect(await reminders.countDocuments({ userId: caio.id })).toBe(3);
    });

    it('two accounts may each hold the same reminder', async () => {
      const [dina, edu] = (await app.signUpAll('dina', 'edu')) as [TestAccount, TestAccount];

      await post(dina, newShape(DAY)).expect(201);
      await post(edu, newShape(DAY)).expect(201);
    });

    it('AR-15, AR-37: identical requests at once are one 201 and the rest 409, never a 500', async () => {
      const [fabi] = (await app.signUpAll('fabi')) as [TestAccount];

      const answers = await Promise.all(
        Array.from({ length: 6 }, () => post(fabi, newShape(3 * DAY, '1º Leilão'))),
      );

      const statuses = answers.map((answer) => answer.status).sort();
      expect(statuses).toEqual([201, 409, 409, 409, 409, 409]);
      expect(await reminders.countDocuments({ userId: fabi.id })).toBe(1);
    });

    it('a deleted reminder frees its place: the same one can be made again', async () => {
      const [gil] = (await app.signUpAll('gil')) as [TestAccount];
      const first = await post(gil, newShape(DAY)).expect(201);
      await app
        .as(gil)
        .delete(`/api/reminders/${(first.body as ReminderBody)._id}`)
        .expect(204);

      await post(gil, newShape(DAY)).expect(201);
    });

    it('BR-007-14: a send time that has passed is refused at creation, saving nothing', async () => {
      const [hana] = (await app.signUpAll('hana')) as [TestAccount];

      // 08/02 minus 30 days is before the clock (15/01)
      const refused = await post(hana, newShape(30 * DAY)).expect(400);

      expect(refused.body).toEqual({ code: 'REMINDER_DATE_IN_PAST', context: {} });
      expect(await reminders.countDocuments({ userId: hana.id })).toBe(0);
    });

    it('BR-007-13: unknown property, unknown round, open-ended round and unavailable property are refused', async () => {
      const [ivo] = (await app.signUpAll('ivo')) as [TestAccount];

      expect((await post(ivo, newShape(DAY, '2º Leilão', 'NOPE')).expect(404)).body).toMatchObject({
        code: 'AUCTION_NOT_FOUND',
      });
      expect((await post(ivo, newShape(DAY, '3º Leilão')).expect(422)).body).toMatchObject({
        code: 'REMINDER_ROUND_NOT_FOUND',
      });
      expect(
        (await post(ivo, newShape(DAY, 'Venda Direta', 'REM_OPEN')).expect(422)).body,
      ).toMatchObject({ code: 'REMINDER_ROUND_NOT_FOUND' });
      expect(
        (await post(ivo, newShape(DAY, '1º Leilão', 'REM_OFF')).expect(409)).body,
      ).toMatchObject({ code: 'AUCTION_NOT_ACTIVE' });
    });

    it('BR-007-15: a lead time that is not a whole number of minutes from 0 to 366 days is a 400', async () => {
      const [jade] = (await app.signUpAll('jade')) as [TestAccount];

      for (const leadMinutes of [-1, 1.5, 527041]) {
        await post(jade, newShape(leadMinutes)).expect(400);
      }
    });
  });

  // AR-28: what the deployed ReminderButton and RemindersPage send.
  describe('the legacy request shape (AR-28)', () => {
    it('maps auctionId + scheduledAt to the round and lead time; the channel is ignored', async () => {
      const [kai] = (await app.signUpAll('kai')) as [TestAccount];

      const created = await post(kai, {
        auctionId: CODE,
        channel: 'EMAIL',
        scheduledAt: '2099-02-07T13:00:00.000Z',
        description: 'visitar',
      }).expect(201);

      expect(created.body).toMatchObject({
        auctionCode: CODE,
        roundLabel: '2º Leilão',
        leadMinutes: DAY,
        sendAt: '2099-02-07T13:00:00.000Z',
        scheduledAt: '2099-02-07T13:00:00.000Z',
        state: 'SCHEDULED',
        status: 'PENDING',
        description: 'visitar',
        auction: { code: CODE },
      });
    });

    it('#170, #222: an SMS or WhatsApp reminder is no longer refused for a free account without a phone; it is e-mail', async () => {
      const [lia] = (await app.signUpAll('lia')) as [TestAccount];

      // different times: the same one twice would be a duplicate (BR-007-16)
      for (const [channel, scheduledAt] of [
        ['SMS', '2099-01-31T13:00:00.000Z'],
        ['WHATSAPP', '2099-01-30T13:00:00.000Z'],
      ]) {
        const created = await post(lia, { auctionId: CODE, channel, scheduledAt }).expect(201);
        expect((created.body as ReminderBody).channel).toBe('EMAIL');
      }
    });

    it('keeps the old refusals with their codes', async () => {
      const [mel] = (await app.signUpAll('mel')) as [TestAccount];
      const legacy = (scheduledAt: string, auctionId = CODE) => ({
        auctionId,
        channel: 'EMAIL',
        scheduledAt,
      });

      expect((await post(mel, legacy('2099-01-15T12:00:00.000Z')).expect(400)).body).toMatchObject({
        code: 'REMINDER_DATE_IN_PAST',
      });
      expect((await post(mel, legacy('2099-02-09T13:00:00.000Z')).expect(400)).body).toMatchObject({
        code: 'REMINDER_AFTER_AUCTION_START',
      });
      expect(
        (await post(mel, legacy('2099-02-07T13:00:00.000Z', 'NOPE')).expect(404)).body,
      ).toMatchObject({ code: 'AUCTION_NOT_FOUND' });
    });

    it('lists the reminders by send time with the fields the deployed UI reads', async () => {
      const [noa] = (await app.signUpAll('noa')) as [TestAccount];
      await post(noa, newShape(0, '2º Leilão')).expect(201); // 08/02 13:00Z
      await post(noa, newShape(0, '1º Leilão')).expect(201); // 01/02 13:00Z

      const list = (await app.as(noa).get('/api/reminders').expect(200)).body as {
        items: ReminderBody[];
        total: number;
      };

      expect(list.total).toBe(2);
      expect(list.items.map((item) => item.sendAt)).toEqual([FIRST, SECOND]); // BR-007-22
      expect(list.items[0]).toMatchObject({
        channel: 'EMAIL',
        scheduledAt: FIRST,
        status: 'PENDING',
        auction: { code: CODE },
      });
    });
  });

  describe('changing and deleting (BR-007-20)', () => {
    it('PATCH on a scheduled reminder recomputes the send time from the new lead time', async () => {
      const [ola] = (await app.signUpAll('ola')) as [TestAccount];
      const created = await post(ola, newShape(DAY)).expect(201);
      const id = (created.body as ReminderBody)._id;

      const changed = await app
        .as(ola)
        .patch(`/api/reminders/${id}`)
        .send({ leadMinutes: 60 })
        .expect(200);

      expect(changed.body).toMatchObject({
        leadMinutes: 60,
        sendAt: '2099-02-08T12:00:00.000Z',
        scheduledAt: '2099-02-08T12:00:00.000Z', // AR-28: in sync
        state: 'SCHEDULED',
      });
      expect(await stored(id)).toMatchObject({
        leadMinutes: 60,
        scheduledAt: new Date('2099-02-08T12:00:00.000Z'),
      });
    });

    it('PATCH to a lead time that is past is refused; to one another reminder holds is 409; both leave it unchanged', async () => {
      const [pat] = (await app.signUpAll('pat')) as [TestAccount];
      const a = (await post(pat, newShape(DAY)).expect(201)).body as ReminderBody;
      await post(pat, newShape(60)).expect(201);

      const past = await app
        .as(pat)
        .patch(`/api/reminders/${a._id}`)
        .send({ leadMinutes: 40 * DAY })
        .expect(400);
      const twin = await app
        .as(pat)
        .patch(`/api/reminders/${a._id}`)
        .send({ leadMinutes: 60 })
        .expect(409);

      expect(past.body).toMatchObject({ code: 'REMINDER_DATE_IN_PAST' });
      expect(twin.body).toEqual({ code: 'REMINDER_DUPLICATE', context: {} });
      expect(await read(pat, a._id)).toMatchObject({ leadMinutes: DAY, sendAt: a.sendAt });
    });

    it('AR-15, BR-007-16: a reminder being sent holds its place: creating, or editing into, an identical one is 409', async () => {
      const [uma] = (await app.signUpAll('uma')) as [TestAccount];
      const sending = (await post(uma, newShape(DAY)).expect(201)).body as ReminderBody;
      const other = (await post(uma, newShape(60)).expect(201)).body as ReminderBody;
      // the claim of a delivery in flight
      await reminders.updateOne(
        { _id: sending._id },
        { $set: { state: 'SENDING', claimToken: 'in-flight', leaseUntil: new Date('2999-01-01') } },
      );

      const created = await post(uma, newShape(DAY)).expect(409);
      const edited = await app
        .as(uma)
        .patch(`/api/reminders/${other._id}`)
        .send({ leadMinutes: DAY })
        .expect(409);

      expect(created.body).toEqual({ code: 'REMINDER_DUPLICATE', context: {} });
      expect(edited.body).toEqual({ code: 'REMINDER_DUPLICATE', context: {} });
      expect(await reminders.countDocuments({ userId: new Types.ObjectId(uma.id) })).toBe(2);
      expect(await read(uma, other._id)).toMatchObject({ leadMinutes: 60 });
    });

    it('PATCH with the legacy scheduledAt moves the send time (the channel is ignored)', async () => {
      const [quin] = (await app.signUpAll('quin')) as [TestAccount];
      const created = (await post(quin, newShape(DAY)).expect(201)).body as ReminderBody;

      const changed = await app
        .as(quin)
        .patch(`/api/reminders/${created._id}`)
        .send({ channel: 'SMS', scheduledAt: '2099-02-06T13:00:00.000Z' })
        .expect(200);

      expect(changed.body).toMatchObject({
        leadMinutes: 2 * DAY,
        sendAt: '2099-02-06T13:00:00.000Z',
        channel: 'EMAIL',
      });
    });

    it.each([
      ['SENT', 'SENT'],
      ['FAILED', 'CANCELLED'],
      ['CANCELLED', 'CANCELLED'],
    ])(
      'a %s reminder is read-only: PATCH and DELETE are 409 and change nothing',
      async (state, status) => {
        const [rui] = (await app.signUpAll(`rui-${state.toLowerCase()}`)) as [TestAccount];
        const id = ((await post(rui, newShape(DAY)).expect(201)).body as ReminderBody)._id;
        await reminders.updateOne({ _id: id }, { $set: { state, status } });
        const before = await stored(id);

        const patched = await app
          .as(rui)
          .patch(`/api/reminders/${id}`)
          .send({ leadMinutes: 60 })
          .expect(409);
        const deleted = await app.as(rui).delete(`/api/reminders/${id}`).expect(409);

        expect(patched.body).toEqual({ code: 'REMINDER_ALREADY_SENT', context: {} });
        expect(deleted.body).toEqual({ code: 'REMINDER_ALREADY_SENT', context: {} });
        expect(await stored(id)).toEqual(before);
        expect((await read(rui, id)).state).toBe(state); // stays in the list
      },
    );

    it('AR-28: a row the previous release marked SENT after the migration is read-only and frees its place', async () => {
      const [ana] = (await app.signUpAll('ana')) as [TestAccount];
      const id = ((await post(ana, newShape(DAY)).expect(201)).body as ReminderBody)._id;
      // The previous release's scheduler writes only the legacy fields: `state` stays SCHEDULED.
      await reminders.updateOne({ _id: id }, { $set: { status: 'SENT' } });

      expect((await read(ana, id)).state).toBe('SENT');
      const deleted = await app.as(ana).delete(`/api/reminders/${id}`).expect(409);
      expect(deleted.body).toEqual({ code: 'REMINDER_ALREADY_SENT', context: {} });
      // AR-15: the unique index only holds PENDING ones, so the same reminder can be made again.
      await post(ana, newShape(DAY)).expect(201);
    });

    it('AR-28: a send time the previous release moved wins over the stored sendAt', async () => {
      const [bia] = (await app.signUpAll('bia')) as [TestAccount];
      const id = ((await post(bia, newShape(DAY)).expect(201)).body as ReminderBody)._id;
      const moved = new Date('2099-02-06T13:00:00.000Z');
      await reminders.updateOne({ _id: id }, { $set: { scheduledAt: moved } });

      expect(await read(bia, id)).toMatchObject({
        sendAt: moved.toISOString(),
        scheduledAt: moved.toISOString(),
      });
    });

    it('DELETE removes a scheduled reminder', async () => {
      const [sol] = (await app.signUpAll('sol')) as [TestAccount];
      const id = ((await post(sol, newShape(DAY)).expect(201)).body as ReminderBody)._id;

      await app.as(sol).delete(`/api/reminders/${id}`).expect(204);

      await app.as(sol).get(`/api/reminders/${id}`).expect(404);
    });
  });

  describe('delivery by the current scheduler (AR-28)', () => {
    it('sends a due scheduled reminder by e-mail and writes state SENT, status SENT and sentAt together', async () => {
      const [tom] = (await app.signUpAll('tom')) as [TestAccount];
      const id = (
        (await post(tom, newShape(10 * DAY, '1º Leilão')).expect(201)).body as ReminderBody
      )._id;
      const sent = app.harness.mailbox.reminderEmails.length;
      app.harness.clock.advance(8 * DAY * 60_000); // past 22/01 13:00Z, before the round (01/02)

      await app.harness.moduleRef.get(RemindersScheduler).processReminders();

      expect(app.harness.mailbox.reminderEmails.slice(sent).map((mail) => mail.email)).toContain(
        tom.email,
      );
      // read from the database: the clock moved past the access token's life
      const after = await stored(id);
      expect(after).toMatchObject({ state: 'SENT', status: 'SENT', channel: 'EMAIL' });
      expect(after?.sentAt).toEqual(app.harness.clock.now());
    });

    it('a legacy SMS row (the previous release) is delivered by e-mail too', async () => {
      const [uli] = (await app.signUpAll('uli')) as [TestAccount];
      const row = await reminders.collection.insertOne({
        userId: await userId(uli),
        auction: (await auctions.findOne({ code: CODE }).lean())?._id,
        channel: 'SMS',
        scheduledAt: new Date(app.harness.clock.now().getTime() - 60_000),
        status: 'PENDING',
      } as never);
      const before = app.harness.mailbox.reminderEmails.length;

      await app.harness.moduleRef.get(RemindersScheduler).processReminders();

      expect(app.harness.mailbox.reminderEmails.length).toBe(before + 1);
      expect(await stored(String(row.insertedId))).toMatchObject({ status: 'SENT', state: 'SENT' });
    });
  });

  it('unauthenticated calls are 401', async () => {
    const server = app.harness.app.getHttpServer() as Parameters<typeof request>[0];

    await request(server).get('/api/reminders').expect(401);
    await request(server).post('/api/reminders').send(newShape(DAY)).expect(401);
    await request(server)
      .patch('/api/reminders/64b7f00000000000000ffff1')
      .send({ leadMinutes: 1 })
      .expect(401);
    await request(server).delete('/api/reminders/64b7f00000000000000ffff1').expect(401);
  });

  async function userId(account: TestAccount) {
    const { Types } = await import('mongoose');
    return new Types.ObjectId(account.id);
  }
});
