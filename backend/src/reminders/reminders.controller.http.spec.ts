// HTTP contract of the reminder commands (TESTING §2): validation of the bodies, status codes,
// the owner (the signed-in user, never a body field) handed to the service, and the response DTO,
// with RemindersService stubbed.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Types } from 'mongoose';
import { RemindersController } from './reminders.controller.js';
import { RemindersService } from './reminders.service.js';
import { ReminderChannel, ReminderState, ReminderStatus } from './schemas/reminder.schema.js';
import { DomainError } from '../common/errors/domain-error.js';
import { ConfigModule } from '@nestjs/config';
import { testEnv } from '../../test/support/test-env.js';
import {
  RemindersAccountThrottlerGuard,
  RemindersThrottlerModule,
} from './reminders-throttler.module.js';
import { createHttpApp, TEST_USER } from '../../test/support/http-app.js';

// SPEC-002: the controller hands the service the request's AccessContext, built for the signed-in
// user (BR-002-11), never an id from the request.
const AS_TEST_USER = expect.objectContaining({ accountId: TEST_USER.userId });

const REMINDER = {
  _id: new Types.ObjectId('64b7f00000000000000000bb'),
  channel: ReminderChannel.SMS,
  scheduledAt: new Date('2026-02-01T09:00:00.000Z'),
  description: 'Bid before noon',
  status: ReminderStatus.PENDING,
  auctionCode: 'A1',
  roundLabel: '2º Leilão',
  dateAt: new Date('2026-02-02T09:00:00.000Z'),
  leadMinutes: 1440,
  sendAt: new Date('2026-02-01T09:00:00.000Z'),
  state: ReminderState.SCHEDULED,
  cancelReason: null,
  sentAt: null,
  createdAt: new Date('2026-01-15T12:00:00.000Z'),
  auction: null, // the auction was removed: the DTO answers empty values
};
const EXPECTED = {
  _id: '64b7f00000000000000000bb',
  auctionCode: 'A1',
  roundLabel: '2º Leilão',
  dateAt: '2026-02-02T09:00:00.000Z',
  leadMinutes: 1440,
  sendAt: '2026-02-01T09:00:00.000Z',
  state: 'SCHEDULED',
  cancelReason: null,
  sentAt: null,
  channel: 'SMS',
  scheduledAt: '2026-02-01T09:00:00.000Z',
  description: 'Bid before noon',
  status: 'PENDING',
  createdAt: '2026-01-15T12:00:00.000Z',
  auction: { _id: '', code: '', title: null, city: null, state: null, detailsUrl: null },
};

describe('RemindersController over HTTP', () => {
  const reminders = {
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  let app: INestApplication;

  beforeAll(async () => {
    app = await createHttpApp({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, validate: () => testEnv() }),
        RemindersThrottlerModule, // SC-04: the write routes carry the per-account guard
      ],
      controllers: [RemindersController],
      providers: [
        RemindersAccountThrottlerGuard,
        { provide: RemindersService, useValue: reminders },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    reminders.findOne.mockResolvedValue(REMINDER);
    reminders.create.mockResolvedValue(REMINDER);
    reminders.update.mockResolvedValue(REMINDER);
    reminders.delete.mockResolvedValue(undefined);
  });

  it('GET /api/reminders/:id answers the caller’s reminder as a response DTO', async () => {
    const res = await request(app.getHttpServer()).get('/api/reminders/abc').expect(200);

    expect(res.body).toEqual(EXPECTED);
    expect(reminders.findOne).toHaveBeenCalledWith(AS_TEST_USER, 'abc');
  });

  // AR-28: a row the previous release wrote has no sendAt, state or round; the response reads it
  // from its legacy fields.
  it('GET /api/reminders/:id reads a legacy row (no state, no sendAt) from its status and scheduledAt', async () => {
    reminders.findOne.mockResolvedValue({
      _id: REMINDER._id,
      channel: ReminderChannel.EMAIL,
      scheduledAt: REMINDER.scheduledAt,
      status: ReminderStatus.SENT,
      createdAt: REMINDER.createdAt,
      auction: { _id: new Types.ObjectId('64b7f00000000000000000cc'), code: 'A9', address: {} },
    });

    const res = await request(app.getHttpServer()).get('/api/reminders/abc').expect(200);

    expect(res.body).toMatchObject({
      auctionCode: 'A9',
      roundLabel: null,
      dateAt: null,
      leadMinutes: null,
      sendAt: '2026-02-01T09:00:00.000Z',
      state: 'SENT',
      status: 'SENT',
    });
  });

  it('GET /api/reminders/:id answers 404 REMINDER_NOT_FOUND for a reminder that is not theirs', async () => {
    reminders.findOne.mockRejectedValue(new DomainError('REMINDER_NOT_FOUND'));

    const res = await request(app.getHttpServer()).get('/api/reminders/abc').expect(404);

    expect(res.body).toEqual({ code: 'REMINDER_NOT_FOUND', context: {} });
  });

  it('POST /api/reminders creates a reminder for the signed-in user (201)', async () => {
    const body = {
      auctionId: 'A1',
      channel: 'SMS',
      scheduledAt: '2026-02-01T09:00:00.000Z',
      description: 'Bid before noon',
    };

    const res = await request(app.getHttpServer()).post('/api/reminders').send(body).expect(201);

    expect(res.body).toEqual(EXPECTED);
    expect(reminders.create).toHaveBeenCalledWith(AS_TEST_USER, body);
  });

  it('POST /api/reminders accepts the new shape (no channel, no scheduledAt)', async () => {
    const body = { auctionCode: 'A1', roundLabel: '2º Leilão', leadMinutes: 0 };

    await request(app.getHttpServer()).post('/api/reminders').send(body).expect(201);

    expect(reminders.create).toHaveBeenCalledWith(AS_TEST_USER, body);
  });

  it.each([
    ['a lead time that is not an integer', { leadMinutes: 1.5 }],
    ['a negative lead time', { leadMinutes: -1 }],
    ['a lead time over 366 days', { leadMinutes: 527041 }],
    ['a lead time that is text', { leadMinutes: '60' }],
    ['a missing roundLabel', { roundLabel: undefined }],
    ['a missing auctionCode', { auctionCode: undefined }],
    ['a missing leadMinutes', { leadMinutes: undefined }],
  ])('POST /api/reminders (new shape) refuses %s with 400', async (_name, override) => {
    const body = { auctionCode: 'A1', roundLabel: '2º Leilão', leadMinutes: 60, ...override };

    await request(app.getHttpServer()).post('/api/reminders').send(body).expect(400);

    expect(reminders.create).not.toHaveBeenCalled();
  });

  it('SC-10: an auctionCode over 40 characters is a 400 VALIDATION_FAILED naming it, before the service', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/reminders')
      .send({ auctionCode: 'x'.repeat(10_000), roundLabel: '2º Leilão', leadMinutes: 60 })
      .expect(400);

    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(JSON.stringify(res.body)).toContain('auctionCode');
    expect(reminders.create).not.toHaveBeenCalled();
  });

  it('SC-10: a legacy auctionId over 40 characters is a 400 VALIDATION_FAILED naming it', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/reminders')
      .send({
        auctionId: 'x'.repeat(10_000),
        channel: 'EMAIL',
        scheduledAt: '2026-02-01T09:00:00.000Z',
      })
      .expect(400);

    expect(JSON.stringify(res.body)).toContain('auctionId');
    expect(reminders.create).not.toHaveBeenCalled();
  });

  it('SC-10: a code of exactly 40 characters is accepted', async () => {
    reminders.create.mockResolvedValue({ _id: 'abc' });
    await request(app.getHttpServer())
      .post('/api/reminders')
      .send({ auctionCode: 'x'.repeat(40), roundLabel: '2º Leilão', leadMinutes: 60 })
      .expect(201);
  });

  it('POST /api/reminders answers 409 REMINDER_DUPLICATE for an identical scheduled reminder', async () => {
    reminders.create.mockRejectedValue(new DomainError('REMINDER_DUPLICATE'));

    const res = await request(app.getHttpServer())
      .post('/api/reminders')
      .send({ auctionCode: 'A1', roundLabel: '2º Leilão', leadMinutes: 60 })
      .expect(409);

    expect(res.body).toEqual({ code: 'REMINDER_DUPLICATE', context: {} });
  });

  it.each([
    ['an unknown channel', { channel: 'PIGEON' }],
    ['a scheduledAt that is not a date', { scheduledAt: 'tomorrow' }],
    ['a legacy request without scheduledAt', { scheduledAt: undefined }],
    ['a description over 500 characters', { description: 'x'.repeat(501) }],
  ])('POST /api/reminders refuses %s with 400', async (_name, override) => {
    const body = {
      auctionId: 'A1',
      channel: 'EMAIL',
      scheduledAt: '2026-02-01T09:00:00.000Z',
      ...override,
    };

    await request(app.getHttpServer()).post('/api/reminders').send(body).expect(400);

    expect(reminders.create).not.toHaveBeenCalled();
  });

  it('PATCH /api/reminders/:id changes the reminder with the validated body', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/reminders/abc')
      .send({ description: 'new' })
      .expect(200);

    expect(res.body).toEqual(EXPECTED);
    expect(reminders.update).toHaveBeenCalledWith(AS_TEST_USER, 'abc', { description: 'new' });
  });

  it('PATCH /api/reminders/:id takes a new lead time', async () => {
    await request(app.getHttpServer())
      .patch('/api/reminders/abc')
      .send({ leadMinutes: 60 })
      .expect(200);

    expect(reminders.update).toHaveBeenCalledWith(AS_TEST_USER, 'abc', { leadMinutes: 60 });
  });

  it.each([1.5, -1, 527041, '60'])(
    'PATCH /api/reminders/:id refuses a lead time of %s',
    async (leadMinutes) => {
      await request(app.getHttpServer())
        .patch('/api/reminders/abc')
        .send({ leadMinutes })
        .expect(400);

      expect(reminders.update).not.toHaveBeenCalled();
    },
  );

  it('PATCH /api/reminders/:id refuses a body with an invalid channel', async () => {
    await request(app.getHttpServer())
      .patch('/api/reminders/abc')
      .send({ channel: 'PIGEON' })
      .expect(400);

    expect(reminders.update).not.toHaveBeenCalled();
  });

  it('DELETE /api/reminders/:id answers 204 with no body', async () => {
    const res = await request(app.getHttpServer()).delete('/api/reminders/abc').expect(204);

    expect(res.text).toBe('');
    expect(reminders.delete).toHaveBeenCalledWith(AS_TEST_USER, 'abc');
  });

  it('DELETE /api/reminders/:id answers 409 for a reminder already sent', async () => {
    reminders.delete.mockRejectedValue(new DomainError('REMINDER_ALREADY_SENT'));

    const res = await request(app.getHttpServer()).delete('/api/reminders/abc').expect(409);

    expect(res.body).toEqual({ code: 'REMINDER_ALREADY_SENT', context: {} });
  });
});
