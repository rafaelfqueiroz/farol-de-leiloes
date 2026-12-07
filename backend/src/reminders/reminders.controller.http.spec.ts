// HTTP contract of the reminder commands (TESTING §2): validation of the bodies, status codes,
// the owner (the signed-in user, never a body field) handed to the service, and the response DTO,
// with RemindersService stubbed.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Types } from 'mongoose';
import { RemindersController } from './reminders.controller.js';
import { RemindersService } from './reminders.service.js';
import { ReminderState } from './schemas/reminder.schema.js';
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
  description: 'Bid before noon',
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
  description: 'Bid before noon',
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

  // AR-28 contract: the response carries the new fields only; a fixed-time reminder (no round, a
  // row 0017 could not resolve) answers its own send time and state, and the code of its auction.
  it('GET /api/reminders/:id answers a fixed-time reminder with no legacy field', async () => {
    reminders.findOne.mockResolvedValue({
      _id: REMINDER._id,
      roundLabel: null,
      dateAt: null,
      leadMinutes: null,
      sendAt: REMINDER.sendAt,
      state: ReminderState.SENT,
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
    });
    for (const legacy of ['channel', 'scheduledAt', 'status']) {
      expect(res.body).not.toHaveProperty(legacy);
    }
  });

  it('GET /api/reminders/:id answers 404 REMINDER_NOT_FOUND for a reminder that is not theirs', async () => {
    reminders.findOne.mockRejectedValue(new DomainError('REMINDER_NOT_FOUND'));

    const res = await request(app.getHttpServer()).get('/api/reminders/abc').expect(404);

    expect(res.body).toEqual({ code: 'REMINDER_NOT_FOUND', context: {} });
  });

  it('POST /api/reminders creates a reminder for the signed-in user (201)', async () => {
    const body = {
      auctionCode: 'A1',
      roundLabel: '2º Leilão',
      leadMinutes: 1440,
      description: 'Bid before noon',
    };

    const res = await request(app.getHttpServer()).post('/api/reminders').send(body).expect(201);

    expect(res.body).toEqual(EXPECTED);
    expect(reminders.create).toHaveBeenCalledWith(AS_TEST_USER, body);
  });

  it('POST /api/reminders takes a lead time of zero (at the date itself)', async () => {
    const body = { auctionCode: 'A1', roundLabel: '2º Leilão', leadMinutes: 0 };

    await request(app.getHttpServer()).post('/api/reminders').send(body).expect(201);

    expect(reminders.create).toHaveBeenCalledWith(AS_TEST_USER, body);
  });

  // AR-28 contract: the previous shape is gone; a client still sending it gets a 400, never a
  // reminder made from half a request (forbidNonWhitelisted).
  it.each([
    [
      'the legacy shape',
      { auctionId: 'A1', channel: 'EMAIL', scheduledAt: '2026-02-01T09:00:00.000Z' },
    ],
    ['a legacy auctionId beside the new shape', { auctionId: 'A1' }],
    ['a channel', { channel: 'EMAIL' }],
    ['a scheduledAt', { scheduledAt: '2026-02-01T09:00:00.000Z' }],
  ])('POST /api/reminders refuses %s with 400 VALIDATION_FAILED', async (name, extra) => {
    const body =
      name === 'the legacy shape'
        ? extra
        : { auctionCode: 'A1', roundLabel: '2º Leilão', leadMinutes: 60, ...extra };

    const res = await request(app.getHttpServer()).post('/api/reminders').send(body).expect(400);

    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(reminders.create).not.toHaveBeenCalled();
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

  it('POST /api/reminders refuses a description over 500 characters with 400', async () => {
    const body = {
      auctionCode: 'A1',
      roundLabel: '2º Leilão',
      leadMinutes: 60,
      description: 'x'.repeat(501),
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

  // AR-28 contract: the legacy time and channel are no longer part of a change.
  it.each([
    ['a channel', { channel: 'EMAIL' }],
    ['a scheduledAt', { scheduledAt: '2026-02-01T09:00:00.000Z' }],
  ])('PATCH /api/reminders/:id refuses %s with 400 VALIDATION_FAILED', async (_name, body) => {
    const res = await request(app.getHttpServer())
      .patch('/api/reminders/abc')
      .send(body)
      .expect(400);

    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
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
