// SPEC-007 BR-007-18, BR-007-19 / #157: the service's side of delivery and date sync. The claim, the
// settle (state with its legacy status, AR-28) and the sync of a property's reminders.
import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { RemindersService, type ClaimOutcome } from './reminders.service.js';
import { ReminderCancelReason, ReminderState, ReminderStatus } from './schemas/reminder.schema.js';

type Deps = ConstructorParameters<typeof RemindersService>;

const NOW = new Date('2099-03-01T12:00:00.000Z');
const MAR_09 = new Date('2099-03-09T13:00:00.000Z');
const MAR_16 = new Date('2099-03-16T13:00:00.000Z');
const ID = new Types.ObjectId();

function aRepository(page: unknown[] = []) {
  return {
    claimDueAcrossAccounts: vi.fn().mockResolvedValue(null),
    settleClaimAcrossAccounts: vi.fn().mockResolvedValue(true),
    findDueAcrossAccounts: vi.fn().mockResolvedValue([]),
    findScheduledOfPropertyAcrossAccounts: vi.fn().mockResolvedValue(page),
    updateScheduledAcrossAccounts: vi.fn().mockResolvedValue(true),
    codesWithScheduledRemindersAcrossAccounts: vi.fn().mockResolvedValue(['A1']),
  };
}

function aService(repository: ReturnType<typeof aRepository>, auction?: object | null) {
  const auctions = {
    findForReminder: vi.fn().mockResolvedValue(auction === null ? null : { auction }),
  };
  const service = new RemindersService(
    repository as unknown as Deps[0],
    {} as Deps[1],
    auctions as unknown as Deps[2],
    new FakeClock(NOW),
  );
  return { service, auctions };
}

const reminder = (overrides: Record<string, unknown> = {}) => ({
  _id: ID,
  claimToken: 'token-1',
  roundLabel: '2º Leilão',
  dateAt: MAR_09,
  leadMinutes: 1440,
  sendAt: new Date('2099-03-08T13:00:00.000Z'),
  scheduledAt: new Date('2099-03-08T13:00:00.000Z'),
  ...overrides,
});

describe('RemindersService.claimDue (#157)', () => {
  it('claims with a fresh token and a lease of ten minutes from the injected clock', async () => {
    const repository = aRepository();
    const { service } = aService(repository);

    await service.claimDue('r1');
    await service.claimDue('r2');

    const [id, now, claim] = repository.claimDueAcrossAccounts.mock.calls[0] as [
      string,
      Date,
      { token: string; leaseUntil: Date },
    ];
    expect([id, now]).toEqual(['r1', NOW]);
    expect(claim.leaseUntil).toEqual(new Date('2099-03-01T12:10:00.000Z'));
    expect(claim.token).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      (repository.claimDueAcrossAccounts.mock.calls[1] as [string, Date, { token: string }])[2]
        .token,
    ).not.toBe(claim.token);
  });

  it('lists the due reminders at the clock’s now', async () => {
    const repository = aRepository();

    await aService(repository).service.getDueReminders(50);

    expect(repository.findDueAcrossAccounts).toHaveBeenCalledWith(NOW, 50);
    await aService(repository).service.getDueReminders();
    expect(repository.findDueAcrossAccounts).toHaveBeenLastCalledWith(NOW, 100);
  });
});

describe('RemindersService.settleClaim (AR-28: a state is always written with its legacy status)', () => {
  const settle = async (outcome: ClaimOutcome) => {
    const repository = aRepository();
    const { service } = aService(repository);
    const applied = await service.settleClaim(reminder() as never, outcome);
    const [id, token, changes, delta] = repository.settleClaimAcrossAccounts.mock.calls[0] ?? [];
    return { applied, id, token, changes, delta };
  };
  const move = { dateAt: MAR_16, sendAt: new Date('2099-03-15T13:00:00.000Z') };

  it('SENT: state and status together, sentAt from the clock, the attempt kept', async () => {
    expect(await settle({ kind: 'SENT' })).toEqual({
      applied: true,
      id: ID.toString(),
      token: 'token-1',
      changes: { state: ReminderState.SENT, status: ReminderStatus.SENT, sentAt: NOW },
      delta: 0,
    });
  });

  it('SENT with a moved date saves the new date and send time (legacy scheduledAt equal)', async () => {
    const { changes } = await settle({ kind: 'SENT', move });
    expect(changes).toEqual({
      state: ReminderState.SENT,
      status: ReminderStatus.SENT,
      sentAt: NOW,
      dateAt: MAR_16,
      sendAt: move.sendAt,
      scheduledAt: move.sendAt,
    });
  });

  it.each([ReminderCancelReason.PROPERTY_UNAVAILABLE, null])(
    'CANCELLED (%s): nothing was sent, so the attempt is given back',
    async (reason) => {
      const { changes, delta } = await settle({ kind: 'CANCELLED', reason });
      expect(changes).toEqual({
        state: ReminderState.CANCELLED,
        status: ReminderStatus.CANCELLED,
        cancelReason: reason,
      });
      expect(delta).toBe(-1);
    },
  );

  it.each([
    [true, 0],
    [false, -1],
  ])(
    'FAILED after a send %s: attempt delta %s; the legacy status says over',
    async (afterSend, delta) => {
      const result = await settle({ kind: 'FAILED', afterSend });
      expect(result.changes).toEqual({
        state: ReminderState.FAILED,
        status: ReminderStatus.CANCELLED,
      });
      expect(result.delta).toBe(delta);
    },
  );

  it('RELEASE: back to SCHEDULED and PENDING, with a deferral and a moved date when given', async () => {
    const nextAttemptAt = new Date('2099-03-01T13:00:00.000Z');
    expect((await settle({ kind: 'RELEASE', afterSend: true })).changes).toEqual({
      state: ReminderState.SCHEDULED,
      status: ReminderStatus.PENDING,
    });
    const deferred = await settle({ kind: 'RELEASE', afterSend: false, nextAttemptAt, move });
    expect(deferred.changes).toEqual({
      state: ReminderState.SCHEDULED,
      status: ReminderStatus.PENDING,
      nextAttemptAt,
      dateAt: MAR_16,
      sendAt: move.sendAt,
      scheduledAt: move.sendAt,
    });
    expect(deferred.delta).toBe(-1);
  });

  it('AR-15: a release that meets the unique index (E11000) settles the reminder CANCELLED as DUPLICATE, the attempt given back', async () => {
    const repository = aRepository();
    repository.settleClaimAcrossAccounts.mockRejectedValueOnce(
      Object.assign(new Error('E11000'), { code: 11000 }),
    );

    const applied = await aService(repository).service.settleClaim(reminder() as never, {
      kind: 'RELEASE',
      afterSend: false,
    });

    expect(applied).toBe(true);
    expect(repository.settleClaimAcrossAccounts.mock.calls[1]?.slice(2)).toEqual([
      {
        state: ReminderState.CANCELLED,
        status: ReminderStatus.CANCELLED,
        cancelReason: ReminderCancelReason.DUPLICATE,
      },
      -1,
    ]);
  });

  it('any other write error, or a duplicate on another outcome, is raised as it is', async () => {
    const duplicate = Object.assign(new Error('E11000'), { code: 11000 });
    for (const [error, outcome] of [
      [new Error('network'), { kind: 'RELEASE', afterSend: false }],
      [duplicate, { kind: 'SENT' }],
    ] as const) {
      const repository = aRepository();
      repository.settleClaimAcrossAccounts.mockRejectedValueOnce(error);
      await expect(
        aService(repository).service.settleClaim(reminder() as never, outcome as ClaimOutcome),
      ).rejects.toBe(error);
    }
  });

  it('a claim token that was never stored settles nothing (an empty token matches no claim)', async () => {
    const repository = aRepository();
    await aService(repository).service.settleClaim({ _id: ID } as never, { kind: 'SENT' });
    expect(repository.settleClaimAcrossAccounts.mock.calls[0]?.[1]).toBe('');
  });
});

describe('RemindersService.decide', () => {
  it('reads the legacy send time (the previous release moves only scheduledAt, AR-28) and the stored property', () => {
    const { service } = aService(aRepository());
    const moved = reminder({ scheduledAt: new Date('2099-03-01T12:00:00.000Z') });

    expect(
      service.decide(
        moved as never,
        {
          available: true,
          rounds: [{ label: '2º Leilão', date: MAR_09 }],
        } as never,
      ),
    ).toEqual({ action: 'KEEP', due: true });
  });

  it('a property that is gone, or a record that predates the available flag', () => {
    const { service } = aService(aRepository());

    expect(service.decide(reminder() as never, null)).toEqual({
      action: 'CANCEL',
      reason: ReminderCancelReason.PROPERTY_UNAVAILABLE,
    });
    expect(
      service.decide(
        reminder() as never,
        { rounds: [{ label: '2º Leilão', date: MAR_09 }] } as never,
      ),
    ).toMatchObject({ action: 'KEEP' });
    expect(service.decide(reminder() as never, { available: true } as never)).toEqual({
      action: 'CANCEL',
      reason: ReminderCancelReason.DATE_REMOVED,
    });
  });

  it('the unconfirmed decision uses the moved date when there is one', () => {
    const { service } = aService(aRepository());

    expect(service.decideUnconfirmed(reminder() as never).action).toBe('DEFER');
    expect(
      service.decideUnconfirmed(reminder() as never, new Date('2099-03-01T11:00:00.000Z')).action,
    ).toBe('FAIL');
  });
});

describe('RemindersService.syncPropertyDates (BR-007-18, BR-007-19)', () => {
  const page = (rows: unknown[]) => aRepository(rows);

  it('moves a reminder whose round moved, as it was read (date, lead time, send time)', async () => {
    const repository = page([reminder()]);
    const { service } = aService(repository, {
      available: true,
      rounds: [{ label: '2º Leilão', date: MAR_16 }],
    });

    expect(await service.syncPropertyDates('A1')).toEqual({ moved: 1, cancelled: 0, failed: 0 });

    expect(repository.updateScheduledAcrossAccounts).toHaveBeenCalledWith(
      expect.objectContaining({ _id: ID, dateAt: MAR_09, leadMinutes: 1440 }),
      {
        dateAt: MAR_16,
        sendAt: new Date('2099-03-15T13:00:00.000Z'),
        scheduledAt: new Date('2099-03-15T13:00:00.000Z'),
      },
    );
  });

  it('cancels with the reason when the property is gone, and fails a date long past', async () => {
    const gone = page([reminder()]);
    expect(await aService(gone, null).service.syncPropertyDates('A1')).toEqual({
      moved: 0,
      cancelled: 1,
      failed: 0,
    });
    expect(gone.updateScheduledAcrossAccounts.mock.calls[0]?.[1]).toEqual({
      state: ReminderState.CANCELLED,
      status: ReminderStatus.CANCELLED,
      cancelReason: ReminderCancelReason.PROPERTY_UNAVAILABLE,
    });

    const past = page([reminder({ dateAt: new Date('2099-02-01T13:00:00.000Z') })]);
    const { service } = aService(past, {
      available: true,
      rounds: [{ label: '2º Leilão', date: new Date('2099-02-01T13:00:00.000Z') }],
    });
    expect(await service.syncPropertyDates('A1')).toEqual({ moved: 0, cancelled: 0, failed: 1 });
    expect(past.updateScheduledAcrossAccounts.mock.calls[0]?.[1]).toEqual({
      state: ReminderState.FAILED,
      status: ReminderStatus.CANCELLED,
    });
  });

  it('a reminder already in step is not written; one a delivery took meanwhile is not counted', async () => {
    const steady = page([reminder()]);
    const { service } = aService(steady, {
      available: true,
      rounds: [{ label: '2º Leilão', date: MAR_09 }],
    });
    expect(await service.syncPropertyDates('A1')).toEqual({ moved: 0, cancelled: 0, failed: 0 });
    expect(steady.updateScheduledAcrossAccounts).not.toHaveBeenCalled();

    const raced = page([reminder()]);
    raced.updateScheduledAcrossAccounts.mockResolvedValue(false);
    expect(
      await aService(raced, { available: false, rounds: [] }).service.syncPropertyDates('A1'),
    ).toEqual({ moved: 0, cancelled: 0, failed: 0 });
  });

  it('a row with no stored date (a fixed-time one) is written against a null date', async () => {
    const repository = page([reminder({ roundLabel: null, dateAt: undefined, leadMinutes: null })]);
    const { service } = aService(repository, { available: false, rounds: [] });

    await service.syncPropertyDates('A1');

    expect(repository.updateScheduledAcrossAccounts.mock.calls[0]?.[0]).toMatchObject({
      _id: ID,
      dateAt: undefined,
    });
  });

  it('reads a long list in pages of 200, after the last id of the page', async () => {
    const first = Array.from({ length: 200 }, () => reminder({ _id: new Types.ObjectId() }));
    const repository = aRepository();
    repository.findScheduledOfPropertyAcrossAccounts
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce([reminder({ _id: new Types.ObjectId() })]);
    const { service } = aService(repository, { available: false, rounds: [] });

    const counts = await service.syncPropertyDates('A1');

    expect(counts.cancelled).toBe(201);
    expect(
      repository.findScheduledOfPropertyAcrossAccounts.mock.calls.map((call) => call[1]),
    ).toEqual([null, first[199]?._id.toString()]);
  });

  it('asks which of the codes have a scheduled reminder', async () => {
    const repository = aRepository();

    expect(
      await aService(repository).service.codesWithScheduledRemindersAcrossAccounts(['A1', 'B2']),
    ).toEqual(['A1']);
    expect(repository.codesWithScheduledRemindersAcrossAccounts).toHaveBeenCalledWith(['A1', 'B2']);
  });
});
