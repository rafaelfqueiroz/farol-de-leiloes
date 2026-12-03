import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { DomainError } from '../common/errors/domain-error.js';
import { RemindersService } from './reminders.service.js';
import { ReminderChannel, ReminderState, ReminderStatus } from './schemas/reminder.schema.js';
import { legacyStatusOf } from './domain/reminder-state.js';
import { STILL_SCHEDULED } from './reminders.repository.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';

type Deps = ConstructorParameters<typeof RemindersService>;

const NOW = new Date('2026-01-15T12:00:00.000Z');
const USER_ID = '64b000000000000000000002';
const AUCTION_ID = new Types.ObjectId('64b000000000000000000001');
const REMINDER_ID = new Types.ObjectId('64b000000000000000000003');
const ctx = await anAccessContext(USER_ID);

/**
 * A stand-in for RemindersRepository (TS-03: the service's port to the reminder model): every
 * method a spy with an answer. The account scoping itself is the repository's, proven against
 * MongoDB in test/integration/operator-injection.spec.ts and through the API in
 * test/isolation/reminders.isolation.spec.ts.
 */
function aRepository(
  opts: { stored?: unknown; populated?: unknown; items?: unknown[]; total?: number } = {},
) {
  return {
    create: vi.fn().mockResolvedValue({ _id: REMINDER_ID }),
    count: vi.fn().mockResolvedValue(opts.total ?? 0),
    findPopulatedPage: vi.fn().mockResolvedValue(opts.items ?? []),
    findPopulatedById: vi.fn().mockResolvedValue(opts.populated ?? null),
    findById: vi.fn().mockResolvedValue(opts.stored ?? null),
    updateById: vi.fn().mockResolvedValue({}),
    deleteById: vi.fn().mockResolvedValue(undefined),
    markSentAcrossAccounts: vi.fn().mockResolvedValue(undefined),
  };
}

function aService(repository: unknown, parts: { auctions?: object; logs?: unknown } = {}) {
  return new RemindersService(
    repository as Deps[0],
    (parts.logs ?? {}) as Deps[1],
    (parts.auctions ?? {}) as Deps[2],
    new FakeClock(NOW),
  );
}

describe('RemindersService.findPageByUser', () => {
  it('lists the caller’s reminders soonest first, one page at a time (AR-35)', async () => {
    const items = [{ _id: 'r1' }, { _id: 'r2' }];
    const repository = aRepository({ items, total: 41 });

    const page = await aService(repository).findPageByUser(ctx, { page: 3, pageSize: 20 });

    expect(page).toEqual({ items, total: 41, page: 3, pageSize: 20 });
    expect(repository.count).toHaveBeenCalledWith(ctx);
    expect(repository.findPopulatedPage).toHaveBeenCalledWith(ctx, { page: 3, pageSize: 20 });
  });
});

describe('RemindersService.findOne', () => {
  it('returns the caller’s reminder scoped to the owner and the literal id', async () => {
    const reminder = { _id: REMINDER_ID };
    const repository = aRepository({ populated: reminder });

    await expect(aService(repository).findOne(ctx, 'r1')).resolves.toBe(reminder);
    expect(repository.findPopulatedById).toHaveBeenCalledWith(ctx, 'r1');
  });

  it('answers REMINDER_NOT_FOUND for a reminder that is not the caller’s (AR-14)', async () => {
    const repository = aRepository({ populated: null });
    await expect(aService(repository).findOne(ctx, 'r1')).rejects.toEqual(
      new DomainError('REMINDER_NOT_FOUND'),
    );
  });
});

// BR-007-20: while SCHEDULED the lead time changes; the send time is recomputed and stays ahead.
describe('RemindersService.update', () => {
  const DATE_AT = new Date('2026-01-20T13:00:00.000Z');

  function anUpdatable(reminder: unknown, parts: { auctions?: object } = {}) {
    // `update` loads the reminder (plain), writes the changes, then re-reads it populated.
    const reread = { _id: REMINDER_ID, reread: true };
    const repository = aRepository({ stored: reminder, populated: reread });
    return { service: aService(repository, parts), repository, reread };
  }

  function aScheduled(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      _id: REMINDER_ID,
      status: ReminderStatus.PENDING,
      state: ReminderState.SCHEDULED,
      channel: ReminderChannel.EMAIL,
      auction: { toString: () => AUCTION_ID.toHexString() },
      auctionCode: 'A1',
      roundLabel: '2º Leilão',
      dateAt: DATE_AT,
      leadMinutes: 1440,
      ...overrides,
    };
  }

  it('answers REMINDER_NOT_FOUND for a reminder that is not the caller’s', async () => {
    const { service } = anUpdatable(null);
    await expect(service.update(ctx, 'r1', {})).rejects.toEqual(
      new DomainError('REMINDER_NOT_FOUND'),
    );
  });

  it.each([ReminderState.SENT, ReminderState.FAILED, ReminderState.CANCELLED])(
    'BR-007-20: refuses to change a %s reminder, writing nothing',
    async (state) => {
      const { service, repository } = anUpdatable(
        aScheduled({ state, status: legacyStatusOf(state) }),
      );
      await expect(service.update(ctx, 'r1', { leadMinutes: 60 })).rejects.toEqual(
        new DomainError('REMINDER_ALREADY_SENT'),
      );
      expect(repository.updateById).not.toHaveBeenCalled();
    },
  );

  it('BR-007-20: refuses a reminder a delivery holds (SENDING)', async () => {
    const { service } = anUpdatable(aScheduled({ state: ReminderState.SENDING }));
    await expect(service.update(ctx, 'r1', { description: 'x' })).rejects.toEqual(
      new DomainError('REMINDER_ALREADY_SENT'),
    );
  });

  it('reads a row the previous release wrote (no state) from its status', async () => {
    const { service, repository } = anUpdatable(aScheduled({ state: undefined }));
    await service.update(ctx, 'r1', { description: 'x' });
    expect(repository.updateById).toHaveBeenCalledTimes(1);

    const sent = anUpdatable(aScheduled({ state: undefined, status: ReminderStatus.SENT }));
    await expect(sent.service.update(ctx, 'r1', { description: 'x' })).rejects.toEqual(
      new DomainError('REMINDER_ALREADY_SENT'),
    );
  });

  it('BR-007-14: a new lead time recomputes the send time, as one conditional write', async () => {
    const { service, repository, reread } = anUpdatable(aScheduled());

    await expect(service.update(ctx, 'r1', { leadMinutes: 60 })).resolves.toBe(reread);

    // 20/01 13:00Z minus 1 hour; `scheduledAt` (legacy) moves with it.
    const sendAt = new Date('2026-01-20T12:00:00.000Z');
    expect(repository.updateById).toHaveBeenCalledWith(
      ctx,
      'r1',
      { leadMinutes: 60, sendAt, scheduledAt: sendAt },
      expect.objectContaining(STILL_SCHEDULED),
    );
  });

  it('AR-15: a send time computed from the date it read is written only while the date and round are still those', async () => {
    const { service, repository } = anUpdatable(aScheduled());

    await service.update(ctx, 'r1', { leadMinutes: 60 });

    expect(repository.updateById).toHaveBeenCalledWith(
      ctx,
      'r1',
      expect.anything(),
      expect.objectContaining({
        dateAt: { $eq: DATE_AT },
        roundLabel: { $eq: '2º Leilão' },
      }),
    );
  });

  it('AR-15: a fixed-time reminder is pinned on its null date and round (null-safe)', async () => {
    const fixed = aScheduled({ roundLabel: undefined, dateAt: undefined, leadMinutes: undefined });
    const { service, repository } = anUpdatable(fixed, {
      auctions: {
        findForReminder: vi.fn().mockResolvedValue({
          id: AUCTION_ID,
          auction: { code: 'A1', available: true, rounds: [] },
        }),
      },
    });

    await service.update(ctx, 'r1', { scheduledAt: '2026-01-16T12:00:00.000Z' });

    expect(repository.updateById).toHaveBeenCalledWith(
      ctx,
      'r1',
      expect.anything(),
      expect.objectContaining({ dateAt: { $eq: null }, roundLabel: { $eq: null } }),
    );
  });

  it('AR-15: a description alone is not pinned on the date', async () => {
    const { service, repository } = anUpdatable(aScheduled());
    await service.update(ctx, 'r1', { description: 'x' });
    expect(repository.updateById).toHaveBeenCalledWith(
      ctx,
      'r1',
      expect.anything(),
      STILL_SCHEDULED,
    );
  });

  it('AR-15: when the date moved between the read and the write it reads again and retries once with the new date', async () => {
    const moved = new Date('2026-01-22T13:00:00.000Z');
    const { service, repository } = anUpdatable(aScheduled());
    repository.findById
      .mockResolvedValueOnce(aScheduled())
      .mockResolvedValueOnce(aScheduled({ dateAt: moved }));
    repository.updateById
      .mockRejectedValueOnce(new DomainError('REMINDER_NOT_FOUND'))
      .mockResolvedValueOnce({});

    await service.update(ctx, 'r1', { leadMinutes: 60 });

    const sendAt = new Date('2026-01-22T12:00:00.000Z');
    expect(repository.updateById).toHaveBeenCalledTimes(2);
    expect(repository.updateById).toHaveBeenLastCalledWith(
      ctx,
      'r1',
      { leadMinutes: 60, sendAt, scheduledAt: sendAt },
      expect.objectContaining({ dateAt: { $eq: moved } }),
    );
  });

  it('AR-15: a second miss answers the not-found as before; a reminder that ended meanwhile, the read-only error', async () => {
    const twice = anUpdatable(aScheduled());
    twice.repository.updateById.mockRejectedValue(new DomainError('REMINDER_NOT_FOUND'));
    await expect(twice.service.update(ctx, 'r1', { leadMinutes: 60 })).rejects.toEqual(
      new DomainError('REMINDER_NOT_FOUND'),
    );
    expect(twice.repository.updateById).toHaveBeenCalledTimes(2);

    const ended = anUpdatable(aScheduled());
    ended.repository.findById
      .mockResolvedValueOnce(aScheduled())
      .mockResolvedValueOnce(
        aScheduled({ state: ReminderState.SENT, status: ReminderStatus.SENT }),
      );
    ended.repository.updateById.mockRejectedValue(new DomainError('REMINDER_NOT_FOUND'));
    await expect(ended.service.update(ctx, 'r1', { leadMinutes: 60 })).rejects.toEqual(
      new DomainError('REMINDER_ALREADY_SENT'),
    );
    expect(ended.repository.updateById).toHaveBeenCalledTimes(1);
  });

  it('refuses a lead time whose send time has passed, writing nothing', async () => {
    const { service, repository } = anUpdatable(aScheduled());
    await expect(service.update(ctx, 'r1', { leadMinutes: 8 * 1440 })).rejects.toEqual(
      new DomainError('REMINDER_DATE_IN_PAST'),
    );
    expect(repository.updateById).not.toHaveBeenCalled();
  });

  it('refuses a lead time on a fixed-time reminder (no date to count back from)', async () => {
    const { service } = anUpdatable(aScheduled({ roundLabel: null, dateAt: null }));
    await expect(service.update(ctx, 'r1', { leadMinutes: 60 })).rejects.toEqual(
      new DomainError('REMINDER_ROUND_NOT_FOUND'),
    );
  });

  it('AR-28: a row the previous release wrote after 0017 (no state, no dateAt) cannot take a lead time: 422 REMINDER_ROUND_NOT_FOUND, writing nothing', async () => {
    const { service, repository } = anUpdatable(
      aScheduled({ state: undefined, roundLabel: undefined, dateAt: undefined }),
    );
    await expect(service.update(ctx, 'r1', { leadMinutes: 60 })).rejects.toEqual(
      new DomainError('REMINDER_ROUND_NOT_FOUND'),
    );
    expect(repository.updateById).not.toHaveBeenCalled();
  });

  it('AR-37: a lead time that makes the reminder identical to another is REMINDER_DUPLICATE', async () => {
    const { service, repository } = anUpdatable(aScheduled());
    repository.updateById.mockRejectedValue(Object.assign(new Error('E11000'), { code: 11000 }));
    await expect(service.update(ctx, 'r1', { leadMinutes: 60 })).rejects.toEqual(
      new DomainError('REMINDER_DUPLICATE'),
    );

    repository.updateById.mockRejectedValue(new Error('connection lost'));
    await expect(service.update(ctx, 'r1', { leadMinutes: 60 })).rejects.toThrow('connection lost');
  });

  it('changes the description (including clearing it) and saves once; `channel` is ignored', async () => {
    const { service, repository, reread } = anUpdatable(aScheduled({ description: 'old' }));

    await expect(
      service.update(ctx, 'r1', { description: '', channel: ReminderChannel.SMS }),
    ).resolves.toBe(reread);

    expect(repository.updateById).toHaveBeenCalledTimes(1);
    expect(repository.updateById).toHaveBeenCalledWith(
      ctx,
      'r1',
      { description: '' },
      STILL_SCHEDULED,
    );
  });

  it('leaves the reminder alone when the update changes nothing', async () => {
    const { service, repository, reread } = anUpdatable(aScheduled());
    await expect(service.update(ctx, 'r1', {})).resolves.toBe(reread);
    expect(repository.updateById).not.toHaveBeenCalled();
  });

  describe('legacy `scheduledAt` (AR-28)', () => {
    const property = (rounds: unknown[]) => ({
      findForReminder: vi.fn().mockResolvedValue({
        id: AUCTION_ID,
        auction: { code: 'A1', available: true, rounds },
      }),
    });
    const rounds = [{ label: '2º Leilão', date: DATE_AT }];

    it('maps the time to a round and a lead time as on create', async () => {
      const auctions = property(rounds);
      const { service, repository } = anUpdatable(aScheduled(), { auctions });

      await service.update(ctx, 'r1', { scheduledAt: '2026-01-19T13:00:00.000Z' });

      const sendAt = new Date('2026-01-19T13:00:00.000Z');
      expect(repository.updateById).toHaveBeenCalledWith(
        ctx,
        'r1',
        {
          roundLabel: '2º Leilão',
          dateAt: DATE_AT,
          leadMinutes: 1440,
          sendAt,
          scheduledAt: sendAt,
        },
        expect.objectContaining(STILL_SCHEDULED),
      );
      expect(auctions.findForReminder).toHaveBeenCalledWith('A1');
    });

    it('finds a row without auctionCode by its auction id', async () => {
      const auctions = property(rounds);
      const { service } = anUpdatable(aScheduled({ auctionCode: undefined }), { auctions });

      await service.update(ctx, 'r1', { scheduledAt: '2026-01-19T13:00:00.000Z' });

      expect(auctions.findForReminder).toHaveBeenCalledWith(AUCTION_ID.toHexString());
    });

    it('refuses to reschedule when the auction was removed', async () => {
      const auctions = { findForReminder: vi.fn().mockResolvedValue(null) };
      const { service } = anUpdatable(aScheduled(), { auctions });

      await expect(
        service.update(ctx, 'r1', { scheduledAt: '2026-01-19T13:00:00.000Z' }),
      ).rejects.toEqual(new DomainError('AUCTION_NOT_FOUND'));
    });

    it('refuses a time after every round', async () => {
      const { service } = anUpdatable(aScheduled(), { auctions: property(rounds) });

      await expect(
        service.update(ctx, 'r1', { scheduledAt: '2026-01-21T13:00:00.000Z' }),
      ).rejects.toEqual(new DomainError('REMINDER_AFTER_AUCTION_START'));
    });

    describe('a fixed-time reminder (no round)', () => {
      const fixed = () => aScheduled({ roundLabel: null, dateAt: null, leadMinutes: null });
      const patch = (scheduledAt: string, auctions: object = property(rounds)) => {
        const built = anUpdatable(fixed(), { auctions });
        return { ...built, run: () => built.service.update(ctx, 'r1', { scheduledAt }) };
      };

      it('just takes the time, which must be ahead', async () => {
        const { run, repository } = patch('2026-01-16T12:00:00.000Z');

        await run();

        const sendAt = new Date('2026-01-16T12:00:00.000Z');
        expect(repository.updateById).toHaveBeenCalledWith(
          ctx,
          'r1',
          { roundLabel: null, dateAt: null, leadMinutes: null, sendAt, scheduledAt: sendAt },
          expect.objectContaining(STILL_SCHEDULED),
        );
        await expect(patch('2026-01-15T12:00:00.000Z').run()).rejects.toEqual(
          new DomainError('REMINDER_DATE_IN_PAST'),
        );
      });

      it('BR-007-13: is refused for a property that is no longer active, writing nothing', async () => {
        const auctions = {
          findForReminder: vi.fn().mockResolvedValue({
            id: AUCTION_ID,
            auction: { code: 'A1', available: false, rounds },
          }),
        };
        const { run, repository } = patch('2026-01-16T12:00:00.000Z', auctions);

        await expect(run()).rejects.toEqual(new DomainError('AUCTION_NOT_ACTIVE'));
        expect(repository.updateById).not.toHaveBeenCalled();
        expect(auctions.findForReminder).toHaveBeenCalledWith('A1');
      });

      it('BR-007-13: is refused when the property is gone', async () => {
        const { run } = patch('2026-01-16T12:00:00.000Z', {
          findForReminder: vi.fn().mockResolvedValue(null),
        });
        await expect(run()).rejects.toEqual(new DomainError('AUCTION_NOT_FOUND'));
      });

      it('BR-007-15: is refused beyond the longest lead time (a year and a day) from now', async () => {
        const { run, repository } = patch('2028-01-15T12:00:00.000Z');

        await expect(run()).rejects.toEqual(new DomainError('VALIDATION_FAILED'));
        expect(repository.updateById).not.toHaveBeenCalled();
      });
    });

    it('the lead time wins when both are sent', async () => {
      const { service, repository } = anUpdatable(aScheduled());

      await service.update(ctx, 'r1', { leadMinutes: 0, scheduledAt: '2026-01-16T12:00:00.000Z' });

      expect(repository.updateById).toHaveBeenCalledWith(
        ctx,
        'r1',
        { leadMinutes: 0, sendAt: DATE_AT, scheduledAt: DATE_AT },
        expect.objectContaining(STILL_SCHEDULED),
      );
    });
  });
});

describe('RemindersService.delete', () => {
  function aDeletable(reminder: unknown) {
    const repository = aRepository({ stored: reminder });
    return { service: aService(repository), repository };
  }

  it('deletes a scheduled reminder of the caller, only while it is still scheduled', async () => {
    const { service, repository } = aDeletable({
      status: ReminderStatus.PENDING,
      state: ReminderState.SCHEDULED,
    });

    await service.delete(ctx, 'r1');

    expect(repository.findById).toHaveBeenCalledWith(ctx, 'r1');
    expect(repository.deleteById).toHaveBeenCalledWith(ctx, 'r1', STILL_SCHEDULED);
  });

  it('answers REMINDER_NOT_FOUND for a reminder that is not the caller’s', async () => {
    const { service, repository } = aDeletable(null);
    await expect(service.delete(ctx, 'r1')).rejects.toEqual(new DomainError('REMINDER_NOT_FOUND'));
    expect(repository.deleteById).not.toHaveBeenCalled();
  });

  it('BR-007-20: keeps a reminder that was already sent', async () => {
    const { service, repository } = aDeletable({
      status: ReminderStatus.SENT,
      state: ReminderState.SENT,
    });
    await expect(service.delete(ctx, 'r1')).rejects.toEqual(
      new DomainError('REMINDER_ALREADY_SENT'),
    );
    expect(repository.deleteById).not.toHaveBeenCalled();
  });
});

describe('RemindersService delivery bookkeeping', () => {
  it('marks a reminder as sent through the named cross-account method (AR-12)', async () => {
    const repository = aRepository();

    await aService(repository).markAsSent('r1');

    // the sent time is the injected clock's now (AR-24)
    expect(repository.markSentAcrossAccounts).toHaveBeenCalledWith('r1', NOW);
  });

  it('logs a notification for the reminder’s own account (BR-002-29)', async () => {
    const logs = { recordDeliveryByJob: vi.fn().mockResolvedValue(undefined) };

    await aService(aRepository(), { logs }).logNotification(
      REMINDER_ID.toHexString(),
      USER_ID,
      ReminderChannel.SMS,
      '+5500000000000',
      false,
      '21211',
    );

    expect(logs.recordDeliveryByJob).toHaveBeenCalledWith(USER_ID, {
      reminderId: REMINDER_ID.toHexString(),
      channel: ReminderChannel.SMS,
      recipient: '+5500000000000',
      success: false,
      errorMessage: '21211',
    });
  });
});
