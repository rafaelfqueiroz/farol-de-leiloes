// SPEC-007 BR-007-13..16 / AR-09, AR-24: creation reaches auctions only through their service, and
// "in the past" is decided against the injected clock. The rounds and the send time are the
// domain's (domain/reminder-schedule.spec.ts); here the service wires them to its ports.
import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { DomainError } from '../common/errors/domain-error.js';
import { RemindersService } from './reminders.service.js';
import { STILL_SCHEDULED } from './reminders.repository.js';
import type { CreateReminderDto } from './dto/create-reminder.dto.js';
import { testBusinessConfig } from '../../test/support/test-env.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';
import { ReminderChannel, ReminderState, ReminderStatus } from './schemas/reminder.schema.js';

type Deps = ConstructorParameters<typeof RemindersService>;

const NOW = new Date('2026-01-15T12:00:00.000Z'); // 09:00 in Brasília
const ctx = await anAccessContext('64b000000000000000000002');
const AUCTION_ID = new Types.ObjectId('64b000000000000000000001');
const REMINDER_ID = new Types.ObjectId('64b000000000000000000003');
const SECOND_ROUND = new Date('2026-01-20T13:00:00.000Z'); // 10h00 Brasília

function aProperty(overrides: Record<string, unknown> = {}) {
  return {
    id: AUCTION_ID,
    auction: {
      code: 'A1',
      available: true,
      rounds: [
        { label: '1º Leilão', date: new Date('2026-01-18T13:00:00.000Z') },
        { label: '2º Leilão', date: SECOND_ROUND },
      ],
      ...overrides,
    },
  };
}

function build(property: unknown = aProperty(), settings: Record<string, string> = {}) {
  const populated = { _id: REMINDER_ID };
  const reminders = {
    create: vi.fn().mockResolvedValue({ _id: REMINDER_ID }),
    findPopulatedById: vi.fn().mockResolvedValue(populated),
    findById: vi.fn(),
    updateById: vi.fn().mockResolvedValue({}),
    findDueAcrossAccounts: vi.fn().mockResolvedValue([]),
    countScheduled: vi.fn().mockResolvedValue(0),
    deleteById: vi.fn().mockResolvedValue(undefined),
  };
  const auctions = { findForReminder: vi.fn().mockResolvedValue(property) };
  const service = new RemindersService(
    reminders as unknown as Deps[0],
    {} as Deps[1],
    auctions as unknown as Deps[2],
    new FakeClock(NOW),
    testBusinessConfig(settings),
  );
  return { service, reminders, auctions, populated };
}

const newShape = (overrides: Partial<CreateReminderDto> = {}) =>
  ({
    auctionCode: 'A1',
    roundLabel: '2º Leilão',
    leadMinutes: 1440,
    ...overrides,
  }) as CreateReminderDto;

// SPEC-007: each account holds at most REMINDERS_MAX_PER_USER scheduled reminders (AR-15, AR-43).
describe('RemindersService.create (the per-account limit)', () => {
  const LIMIT = { REMINDERS_MAX_PER_USER: '3' };
  const limitReached = () => new DomainError('REMINDER_LIMIT_REACHED', { limit: 3 });

  it('creates while the account holds fewer than the limit', async () => {
    const { service, reminders, populated } = build(aProperty(), LIMIT);
    reminders.countScheduled.mockResolvedValue(2);

    await expect(service.create(ctx, newShape())).resolves.toBe(populated);
    expect(reminders.create).toHaveBeenCalledTimes(1);
    expect(reminders.deleteById).not.toHaveBeenCalled();
  });

  it('refuses, saving nothing, when the account already holds the limit', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    reminders.countScheduled.mockResolvedValue(3);

    await expect(service.create(ctx, newShape())).rejects.toEqual(limitReached());
    expect(reminders.create).not.toHaveBeenCalled();
  });

  it('follows REMINDERS_MAX_PER_USER with no code change', async () => {
    const { service, reminders } = build(aProperty(), { REMINDERS_MAX_PER_USER: '7' });
    reminders.countScheduled.mockResolvedValue(6);
    await expect(service.create(ctx, newShape())).resolves.toBeDefined();

    reminders.countScheduled.mockResolvedValue(7);
    await expect(service.create(ctx, newShape())).rejects.toEqual(
      new DomainError('REMINDER_LIMIT_REACHED', { limit: 7 }),
    );
  });

  it('AR-15: recounts after the insert and takes back the reminder it just inserted when over the limit', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    // below the limit on the first look; a concurrent create lands before the recount.
    reminders.countScheduled.mockResolvedValueOnce(2).mockResolvedValueOnce(4);

    await expect(service.create(ctx, newShape())).rejects.toEqual(limitReached());
    expect(reminders.create).toHaveBeenCalledTimes(1);
    expect(reminders.deleteById).toHaveBeenCalledWith(ctx, REMINDER_ID.toString(), STILL_SCHEDULED);
  });

  it('still answers REMINDER_LIMIT_REACHED when the back-off finds the reminder gone or no longer scheduled', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    reminders.countScheduled.mockResolvedValueOnce(2).mockResolvedValueOnce(4);
    reminders.deleteById.mockRejectedValue(new DomainError('REMINDER_NOT_FOUND'));

    await expect(service.create(ctx, newShape())).rejects.toEqual(limitReached());
    expect(reminders.deleteById).toHaveBeenCalledWith(ctx, REMINDER_ID.toString(), STILL_SCHEDULED);
  });

  it('keeps the reminder when the recount is exactly at the limit', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    reminders.countScheduled.mockResolvedValueOnce(2).mockResolvedValueOnce(3);

    await expect(service.create(ctx, newShape())).resolves.toBeDefined();
    expect(reminders.deleteById).not.toHaveBeenCalled();
  });

  it('answers the request’s own refusal before the limit (an invalid request spends nothing)', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    reminders.countScheduled.mockResolvedValue(3);

    await expect(service.create(ctx, newShape({ leadMinutes: 8 * 1440 }))).rejects.toEqual(
      new DomainError('REMINDER_DATE_IN_PAST'),
    );
  });
});

describe('RemindersService.create (new shape)', () => {
  it('BR-007-14: stores the round, the lead time and the send time, with the legacy fields in sync (AR-28)', async () => {
    const { service, reminders, auctions, populated } = build();

    await expect(service.create(ctx, newShape({ description: 'visitar' }))).resolves.toBe(
      populated,
    );

    // 2º Leilão 20/01 13:00Z minus 1 day = 19/01 13:00Z (10h00 Brasília both days).
    const sendAt = new Date('2026-01-19T13:00:00.000Z');
    // BR-002-11: the payload never names the account; the context does.
    expect(reminders.create).toHaveBeenCalledWith(ctx, {
      auction: AUCTION_ID,
      auctionCode: 'A1',
      roundLabel: '2º Leilão',
      dateAt: SECOND_ROUND,
      leadMinutes: 1440,
      sendAt,
      state: ReminderState.SCHEDULED,
      cancelReason: null,
      sentAt: null,
      attempts: 0,
      description: 'visitar',
      channel: ReminderChannel.EMAIL,
      scheduledAt: sendAt,
      status: ReminderStatus.PENDING,
    });
    expect(auctions.findForReminder).toHaveBeenCalledWith('A1');
  });

  it('BR-007-13: AUCTION_NOT_FOUND for an unknown property', async () => {
    const { service, reminders } = build(null);

    await expect(service.create(ctx, newShape())).rejects.toEqual(
      new DomainError('AUCTION_NOT_FOUND'),
    );
    expect(reminders.create).not.toHaveBeenCalled();
  });

  it('BR-007-14: refuses, saving nothing, a send time that has passed', async () => {
    const { service, reminders } = build();

    // 2º Leilão is 5 days + 1 hour ahead: 8 days lead is already past.
    await expect(service.create(ctx, newShape({ leadMinutes: 8 * 1440 }))).rejects.toEqual(
      new DomainError('REMINDER_DATE_IN_PAST'),
    );
    expect(reminders.create).not.toHaveBeenCalled();
  });

  it('BR-007-16 / AR-37: an identical scheduled reminder (E11000, a race included) is REMINDER_DUPLICATE', async () => {
    const { service, reminders } = build();
    reminders.create.mockRejectedValue(Object.assign(new Error('E11000'), { code: 11000 }));

    await expect(service.create(ctx, newShape())).rejects.toEqual(
      new DomainError('REMINDER_DUPLICATE'),
    );
  });

  it('lets any other write failure through (never taken for a duplicate)', async () => {
    const { service, reminders } = build();
    reminders.create.mockRejectedValue(new Error('connection lost'));

    await expect(service.create(ctx, newShape())).rejects.toThrow('connection lost');
  });
});

// AR-28: the deployed UI sends the property number as `auctionId`, a time and a channel.
describe('RemindersService.create (legacy shape)', () => {
  const legacy = (overrides: Record<string, unknown> = {}) =>
    ({
      auctionId: 'A1',
      channel: ReminderChannel.SMS,
      scheduledAt: '2026-01-19T13:00:00.000Z',
      ...overrides,
    }) as unknown as CreateReminderDto;

  it('maps the time to the earliest round at or after it and ignores the channel (DL-007-05)', async () => {
    const { service, reminders, auctions } = build();

    await service.create(ctx, legacy());

    // 19/01 13:00Z is 1 day before the 2º Leilão (the 1º, 18/01, is before it).
    expect(reminders.create).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        roundLabel: '2º Leilão',
        leadMinutes: 1440,
        sendAt: new Date('2026-01-19T13:00:00.000Z'),
        scheduledAt: new Date('2026-01-19T13:00:00.000Z'),
        channel: ReminderChannel.EMAIL,
      }),
    );
    expect(auctions.findForReminder).toHaveBeenCalledWith('A1');
  });

  it('reads a time without an offset as Brasília time, not the server zone (AR-23)', async () => {
    const { service, reminders } = build();

    // 19/01 10:00 in Brasília = 13:00Z.
    await service.create(ctx, legacy({ scheduledAt: '2026-01-19T10:00:00' }));

    expect(reminders.create).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ sendAt: new Date('2026-01-19T13:00:00.000Z') }),
    );
  });

  it('keeps the old refusals: a time at or before now, after every round, a property with no dated round', async () => {
    const past = build();
    await expect(
      past.service.create(ctx, legacy({ scheduledAt: '2026-01-15T12:00:00.000Z' })),
    ).rejects.toEqual(new DomainError('REMINDER_DATE_IN_PAST'));
    const after = build();
    await expect(
      after.service.create(ctx, legacy({ scheduledAt: '2026-01-20T13:00:01.000Z' })),
    ).rejects.toEqual(new DomainError('REMINDER_AFTER_AUCTION_START'));
    const undated = build(aProperty({ rounds: [] }));
    await expect(undated.service.create(ctx, legacy())).rejects.toEqual(
      new DomainError('AUCTION_START_DATE_MISSING'),
    );
  });
});

describe('RemindersService and the clock (AR-24)', () => {
  it('due reminders are those scheduled at or before now', async () => {
    const { service, reminders } = build();

    await service.getDueReminders(10);

    // AR-12: the scheduler's named cross-account read, at the injected clock's now.
    expect(reminders.findDueAcrossAccounts).toHaveBeenCalledWith(NOW, 10);
  });
});
