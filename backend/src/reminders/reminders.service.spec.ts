// SPEC-007 BR-007-13..16 / AR-09, AR-24: creation reaches auctions only through their service, and
// "in the past" is decided against the injected clock. The rounds and the send time are the
// domain's (domain/reminder-schedule.spec.ts); here the service wires them to its ports.
import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { DomainError } from '../common/errors/domain-error.js';
import { RemindersService } from './reminders.service.js';
import type { CreateReminderDto } from './dto/create-reminder.dto.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';
import { ReminderState } from './schemas/reminder.schema.js';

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

function build(property: unknown = aProperty()) {
  const populated = { _id: REMINDER_ID };
  const reminders = {
    create: vi.fn().mockResolvedValue({ _id: REMINDER_ID }),
    findPopulatedById: vi.fn().mockResolvedValue(populated),
    findById: vi.fn(),
    updateById: vi.fn().mockResolvedValue({}),
    findDueAcrossAccounts: vi.fn().mockResolvedValue([]),
  };
  const auctions = { findForReminder: vi.fn().mockResolvedValue(property) };
  const service = new RemindersService(
    reminders as unknown as Deps[0],
    {} as Deps[1],
    auctions as unknown as Deps[2],
    new FakeClock(NOW),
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

describe('RemindersService.create', () => {
  it('BR-007-14: stores the round, the lead time and the send time, and no legacy field (AR-28 contract)', async () => {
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

describe('RemindersService and the clock (AR-24)', () => {
  it('due reminders are those scheduled at or before now', async () => {
    const { service, reminders } = build();

    await service.getDueReminders(10);

    // AR-12: the scheduler's named cross-account read, at the injected clock's now.
    expect(reminders.findDueAcrossAccounts).toHaveBeenCalledWith(NOW, 10);
  });
});
