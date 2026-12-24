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

function build(property: unknown = aProperty(), settings: Record<string, string> = {}) {
  const populated = { _id: REMINDER_ID };
  const reminders = {
    create: vi.fn().mockResolvedValue({ _id: REMINDER_ID }),
    findPopulatedById: vi.fn().mockResolvedValue(populated),
    findById: vi.fn(),
    updateById: vi.fn().mockResolvedValue({}),
    findDueAcrossAccounts: vi.fn().mockResolvedValue([]),
    countScheduled: vi.fn().mockResolvedValue(0),
    countCreatedSince: vi.fn().mockResolvedValue(0),
    deleteById: vi.fn().mockResolvedValue(undefined),
  };
  const auctions = { findForReminder: vi.fn().mockResolvedValue(property) };
  const preferences = { isEmailOn: vi.fn().mockResolvedValue(true) };
  const service = new RemindersService(
    reminders as unknown as Deps[0],
    {} as Deps[1],
    auctions as unknown as Deps[2],
    new FakeClock(NOW),
    testBusinessConfig(settings),
    preferences as unknown as Deps[5],
  );
  return { service, reminders, auctions, populated, preferences };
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
      createdAt: NOW,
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
    expect(reminders.findDueAcrossAccounts).toHaveBeenCalledWith(NOW, 10, undefined);
  });
});

// SPEC-008 BR-008-06 (frame F4c, choice 12 A): no reminder is created that could not be delivered.
describe('RemindersService.create (reminder e-mails off)', () => {
  const off = new DomainError('REMINDER_EMAILS_OFF');

  it('refuses, saving nothing, while the account has reminder e-mails off', async () => {
    const { service, reminders, preferences } = build();
    preferences.isEmailOn.mockResolvedValue(false);

    await expect(service.create(ctx, newShape())).rejects.toEqual(off);

    expect(preferences.isEmailOn).toHaveBeenCalledWith(ctx, 'PROPERTY_DATE_REMINDER');
    expect(reminders.create).not.toHaveBeenCalled();
  });

  it('AR-15: looks again after the insert and takes the reminder back when they were turned off meanwhile', async () => {
    const { service, reminders, preferences } = build();
    preferences.isEmailOn.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await expect(service.create(ctx, newShape())).rejects.toEqual(off);

    expect(reminders.deleteById).toHaveBeenCalledWith(ctx, REMINDER_ID.toString(), STILL_SCHEDULED);
  });
});

// SPEC-007: at most REMINDERS_MAX_CREATED_PER_DAY new reminders per account in 24 hours (AR-15,
// AR-43).
describe('RemindersService.create (new reminders in 24 hours)', () => {
  const LIMIT = { REMINDERS_MAX_CREATED_PER_DAY: '3' };
  const reached = (limit = 3) => new DomainError('REMINDER_DAILY_LIMIT_REACHED', { limit });
  const DAY_MS = 24 * 60 * 60 * 1000;

  /** The account's records, by how long ago each was created, counted as the repository does. */
  const createdAgo = (reminders: ReturnType<typeof build>['reminders'], ...ages: number[]) =>
    reminders.countCreatedSince.mockImplementation((_ctx: unknown, since: Date) =>
      Promise.resolve(ages.filter((age) => NOW.getTime() - age > since.getTime()).length),
    );

  it('creates below the limit, stamped with the clock’s now', async () => {
    const { service, reminders, populated } = build(aProperty(), LIMIT);
    reminders.countCreatedSince.mockResolvedValue(2);

    await expect(service.create(ctx, newShape())).resolves.toBe(populated);

    expect(reminders.create).toHaveBeenCalledWith(ctx, expect.objectContaining({ createdAt: NOW }));
    expect(reminders.countCreatedSince).toHaveBeenCalledWith(ctx, new Date(NOW.getTime() - DAY_MS));
  });

  it('refuses at the limit, saving nothing', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    reminders.countCreatedSince.mockResolvedValue(3);

    await expect(service.create(ctx, newShape())).rejects.toEqual(reached());

    expect(reminders.create).not.toHaveBeenCalled();
  });

  it('no longer counts one created exactly 24 hours ago', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    createdAgo(reminders, 0, 0, DAY_MS);

    await expect(service.create(ctx, newShape())).resolves.toBeDefined();
  });

  it('still counts one created a millisecond less than 24 hours ago', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    createdAgo(reminders, 0, 0, DAY_MS - 1);

    await expect(service.create(ctx, newShape())).rejects.toEqual(reached());
  });

  it('AR-15: counts again after the insert and takes back the reminder over the limit', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    reminders.countCreatedSince.mockResolvedValueOnce(2).mockResolvedValueOnce(4);

    await expect(service.create(ctx, newShape())).rejects.toEqual(reached());

    expect(reminders.deleteById).toHaveBeenCalledWith(ctx, REMINDER_ID.toString(), STILL_SCHEDULED);
  });

  it('keeps the reminder when the second count is exactly the limit', async () => {
    const { service, reminders } = build(aProperty(), LIMIT);
    reminders.countCreatedSince.mockResolvedValueOnce(2).mockResolvedValueOnce(3);

    await expect(service.create(ctx, newShape())).resolves.toBeDefined();

    expect(reminders.deleteById).not.toHaveBeenCalled();
  });

  it('is 50 by default', async () => {
    const { service, reminders } = build();
    reminders.countCreatedSince.mockResolvedValue(49);
    await expect(service.create(ctx, newShape())).resolves.toBeDefined();

    reminders.countCreatedSince.mockResolvedValue(50);
    await expect(service.create(ctx, newShape())).rejects.toEqual(reached(50));
  });
});
