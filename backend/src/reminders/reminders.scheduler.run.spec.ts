import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { spyOnLogger } from '../../test/support/logger-spy.js';
import { RemindersScheduler, REMINDERS_JOB } from './reminders.scheduler.js';
import { ReminderCancelReason } from './schemas/reminder.schema.js';
import { NotificationChannel } from './schemas/notification-log.schema.js';
import type { PopulatedReminder } from './interfaces/reminder.interface.js';
import { RunMode } from '../common/job-execution.js';
import { currentLogContext } from '../common/observability/log-context.js';
import { MAIL_WAIT_EXCEEDED, PermanentMailError, TemporaryMailError } from '../email/mailer.js';

type Deps = ConstructorParameters<typeof RemindersScheduler>;

const NOW = new Date('2026-01-26T13:00:00.000Z');
const after = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

const USER = {
  _id: 'user-1',
  name: 'Fulana Ficticia',
  email: 'fulana.ficticia@example.test',
  phone: '+5500000000000',
  emailVerified: true,
};

const LINKS = {
  headerUrl: 'https://farol.example.test/api/unsubscribe/token-ficticio',
  pageUrl: 'https://farol.example.test/avisos/cancelar#token-ficticio',
};

function aReminder(overrides: Record<string, unknown> = {}): PopulatedReminder {
  return {
    _id: 'reminder-1',
    userId: 'user-1',
    description: 'Bid before noon',
    sendAt: new Date('2026-01-26T13:00:00.000Z'),
    roundLabel: '2º Leilão',
    dateAt: new Date('2026-01-27T13:00:00.000Z'),
    attempts: 1,
    auction: {
      title: 'Apartamento',
      code: 'A1',
      propertyType: 'Casa',
      address: { street: 'Rua Ficticia', neighborhood: 'Centro', city: 'Campinas', state: 'SP' },
    },
    ...overrides,
  } as unknown as PopulatedReminder;
}

function build(reminders: { enabled: boolean; maxAttempts?: number } = { enabled: true }) {
  const config = { maxAttempts: 3, ...reminders };
  const getDueReminders = vi.fn().mockResolvedValue([]);
  const remindersService = {
    getDueReminders,
    // The claim hands back the reminder of the batch, unchanged, unless a test says otherwise.
    claimDue: vi.fn(async (id: string): Promise<PopulatedReminder | null> => {
      const batch = (await getDueReminders.mock.results.slice(-1)[0]?.value) as PopulatedReminder[];
      return batch?.find((reminder) => String(reminder._id) === id) ?? null;
    }),
    decide: vi.fn().mockReturnValue({ action: 'KEEP', due: true }),
    decideUnconfirmed: vi.fn(),
    mayStillWait: vi.fn().mockReturnValue(true),
    settleClaim: vi.fn().mockResolvedValue(true),
    logNotification: vi.fn().mockResolvedValue(undefined),
  };
  const usersService = { findByIdFull: vi.fn().mockResolvedValue(USER) };
  const emailService = {
    sendReminderEmail: vi.fn().mockResolvedValue({ messageId: 'mensagem-ficticia-1' }),
  };
  const jobExecutionService = { recordExecution: vi.fn().mockResolvedValue(undefined) };
  const eligibility = { checkByJob: vi.fn().mockResolvedValue({ send: true }) };
  const unsubscribeLinks = {
    isConfigured: vi.fn().mockReturnValue(true),
    linksFor: vi.fn((): { headerUrl: string; pageUrl: string } | undefined => LINKS),
  };
  const clock = new FakeClock(NOW);
  const scheduler = new RemindersScheduler(
    remindersService as unknown as Deps[0],
    usersService as unknown as Deps[1],
    emailService as unknown as Deps[2],
    jobExecutionService as unknown as Deps[3],
    { reminders: config } as unknown as Deps[4],
    eligibility as unknown as Deps[5],
    clock,
    unsubscribeLinks as unknown as Deps[7],
  );
  /** One reminder handed to the scheduler directly: claimed as it is. */
  const deliver = (reminder: PopulatedReminder) => {
    remindersService.claimDue.mockResolvedValue(reminder);
    return scheduler['processReminder'](reminder);
  };
  return {
    deliver,
    scheduler,
    remindersService,
    usersService,
    emailService,
    jobExecutionService,
    eligibility,
    unsubscribeLinks,
    clock,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('RemindersScheduler.onModuleInit', () => {
  it('announces the every-minute schedule when enabled', async () => {
    const logger = spyOnLogger();
    await build({ enabled: true }).scheduler.onModuleInit();
    expect(logger.loggedText()).toContain('Running every minute');
  });

  it('BR-008-30, AR-25: runs every minute, in Brasília time', () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      RemindersScheduler.prototype,
      'processReminders',
    );
    const options = Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', descriptor?.value as object) as {
      cronTime: string;
      timeZone: string;
    };

    expect(options).toMatchObject({ cronTime: '* * * * *', timeZone: 'America/Sao_Paulo' });
  });

  it('says it is disabled when REMINDERS_ENABLED is false', async () => {
    const logger = spyOnLogger();
    await build({ enabled: false }).scheduler.onModuleInit();
    expect(logger.loggedText()).toContain('disabled');
    expect(logger.loggedText()).not.toContain('Running every minute');
  });
});

describe('RemindersScheduler.processReminders', () => {
  it('does nothing when the job is disabled', async () => {
    const { scheduler, remindersService, jobExecutionService } = build({ enabled: false });

    await scheduler.processReminders();

    expect(remindersService.getDueReminders).not.toHaveBeenCalled();
    expect(jobExecutionService.recordExecution).not.toHaveBeenCalled();
  });

  it('asks for at most 50 due reminders and records no run when none are due: it runs every minute', async () => {
    const { scheduler, remindersService, jobExecutionService } = build();

    await scheduler.processReminders();

    expect(remindersService.getDueReminders).toHaveBeenCalledTimes(1);
    expect(remindersService.getDueReminders).toHaveBeenCalledWith(50, undefined);
    expect(jobExecutionService.recordExecution).not.toHaveBeenCalled();
  });

  const batchOf = (size: number, from = 0) =>
    Array.from({ length: size }, (_, index) =>
      aReminder({ _id: `r${from + index}`, sendAt: after(from + index - 500) }),
    );

  it('BR-008-30: drains a backlog batch by batch, each read after the last of the one before, and records one run', async () => {
    const { scheduler, remindersService, emailService, jobExecutionService } = build();
    remindersService.getDueReminders
      .mockResolvedValueOnce(batchOf(50))
      .mockResolvedValueOnce(batchOf(2, 50));

    await scheduler.processReminders();

    expect(remindersService.getDueReminders.mock.calls).toEqual([
      [50, undefined],
      [50, { _id: 'r49', sendAt: after(49 - 500) }],
    ]);
    expect(emailService.sendReminderEmail).toHaveBeenCalledTimes(52);
    expect(jobExecutionService.recordExecution).toHaveBeenCalledTimes(1);
  });

  it('BR-008-30: starts no new send once the run has used its 50 seconds; the rest wait for the next minute', async () => {
    const { scheduler, remindersService, emailService, jobExecutionService, clock } = build();
    remindersService.getDueReminders.mockResolvedValueOnce(batchOf(50));
    emailService.sendReminderEmail.mockImplementation(() => {
      clock.advance(25_000);
      return Promise.resolve({});
    });

    await scheduler.processReminders();

    expect(emailService.sendReminderEmail).toHaveBeenCalledTimes(2); // at 0 s and at 25 s
    expect(remindersService.getDueReminders).toHaveBeenCalledTimes(1);
    expect(jobExecutionService.recordExecution).toHaveBeenCalledTimes(1);
  });

  it('runs inside a job log context named after the job (AR-46)', async () => {
    const { scheduler, remindersService } = build();
    let seen: string | undefined;
    remindersService.getDueReminders.mockImplementation(() => {
      seen = currentLogContext()?.jobName;
      return Promise.resolve([]);
    });

    await scheduler.processReminders();

    expect(seen).toBe(REMINDERS_JOB);
  });

  it('processes every due reminder, then records one automatic run', async () => {
    const { scheduler, remindersService, jobExecutionService, emailService } = build();
    remindersService.getDueReminders.mockResolvedValue([
      aReminder({ _id: 'r1' }),
      aReminder({ _id: 'r2' }),
    ]);

    await scheduler.processReminders();

    expect(emailService.sendReminderEmail).toHaveBeenCalledTimes(2);
    expect(remindersService.settleClaim.mock.calls.map(([r, outcome]) => [r._id, outcome])).toEqual(
      [
        ['r1', { kind: 'SENT', move: undefined }],
        ['r2', { kind: 'SENT', move: undefined }],
      ],
    );
    expect(jobExecutionService.recordExecution).toHaveBeenCalledTimes(1);
    expect(jobExecutionService.recordExecution).toHaveBeenCalledWith(REMINDERS_JOB, RunMode.AUTO);
  });

  it.each(['closed', 'deactivated'])(
    'BR-010-14, BR-009-15, BR-009-17: a due reminder of a %s account is CANCELLED when found: nothing is sent, fixed-time or not',
    async (status) => {
      const { scheduler, remindersService, usersService, emailService } = build();
      usersService.findByIdFull.mockResolvedValue({ ...USER, status });
      remindersService.getDueReminders.mockResolvedValue([
        aReminder({ _id: 'r1' }),
        aReminder({ _id: 'r2', roundLabel: null, dateAt: null }),
        aReminder({ _id: 'r3' }),
      ]);

      await scheduler.processReminders();

      expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
      expect(remindersService.logNotification).not.toHaveBeenCalled();
      expect(remindersService.settleClaim.mock.calls.map(([, outcome]) => outcome)).toEqual([
        { kind: 'CANCELLED', reason: null },
        { kind: 'CANCELLED', reason: null },
        { kind: 'CANCELLED', reason: null },
      ]);
    },
  );

  it('#157: a reminder another run holds, or no longer due, is not claimed: nothing is sent or written (the owner was read first)', async () => {
    const { scheduler, remindersService, emailService, usersService } = build();
    remindersService.getDueReminders.mockResolvedValue([aReminder({ _id: 'r1' })]);
    remindersService.claimDue.mockResolvedValue(null);

    await scheduler.processReminders();

    expect(usersService.findByIdFull).toHaveBeenCalledWith('user-1'); // read BEFORE the claim (BR-009-17)
    expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
    expect(remindersService.settleClaim).not.toHaveBeenCalled();
  });

  it('sends the reminder as it is claimed, not the copy of the batch', async () => {
    const { scheduler, remindersService, emailService } = build();
    remindersService.getDueReminders.mockResolvedValue([aReminder({ _id: 'r1' })]);
    remindersService.claimDue.mockResolvedValue(
      aReminder({ _id: 'r1', description: 'edited since the batch was read' }),
    );

    await scheduler.processReminders();

    expect(emailService.sendReminderEmail).toHaveBeenCalledWith(
      USER.email,
      expect.objectContaining({ description: 'edited since the batch was read' }),
    );
  });

  it('BR-009-15: an ACTIVE account’s reminder is sent, not cancelled', async () => {
    const { scheduler, remindersService, usersService } = build();
    usersService.findByIdFull.mockResolvedValue({ ...USER, status: 'active' });
    remindersService.getDueReminders.mockResolvedValue([aReminder({ _id: 'r1' })]);

    await scheduler.processReminders();

    expect(remindersService.settleClaim.mock.calls[0]?.[1]).toEqual({
      kind: 'SENT',
      move: undefined,
    });
  });

  it('a reminder whose account no longer exists is cancelled too: it can never be sent', async () => {
    const { scheduler, remindersService, usersService } = build();
    usersService.findByIdFull.mockResolvedValue(null);
    remindersService.getDueReminders.mockResolvedValue([aReminder({ _id: 'r9' })]);

    await scheduler.processReminders();

    expect(remindersService.settleClaim.mock.calls[0]?.[1]).toEqual({
      kind: 'CANCELLED',
      reason: null,
    });
  });

  it('BR-010-14: an account with no status stored is active (AR-28) and is still notified', async () => {
    const { scheduler, remindersService, emailService } = build();
    remindersService.getDueReminders.mockResolvedValue([aReminder()]);

    await scheduler.processReminders();

    expect(emailService.sendReminderEmail).toHaveBeenCalledTimes(1);
  });

  it('logs a failure to load the due reminders by code and does not record a run', async () => {
    const logger = spyOnLogger();
    const { scheduler, remindersService, jobExecutionService } = build();
    remindersService.getDueReminders.mockRejectedValue(new TypeError('boom fulana'));

    await expect(scheduler.processReminders()).resolves.toBeUndefined();

    expect(logger.loggedText()).toContain('Failed to process reminders: TypeError');
    expect(logger.loggedText()).not.toContain('fulana');
    expect(jobExecutionService.recordExecution).not.toHaveBeenCalled();
  });

  it('logs a failed claim by code and goes on with the next reminder', async () => {
    const logger = spyOnLogger();
    const { scheduler, remindersService, emailService } = build();
    remindersService.getDueReminders.mockResolvedValue([
      aReminder({ _id: 'r1' }),
      aReminder({ _id: 'r2' }),
    ]);
    remindersService.claimDue.mockRejectedValueOnce(new TypeError('fulana'));

    await scheduler.processReminders();

    expect(logger.loggedText()).toContain('Error claiming reminder r1: TypeError');
    expect(logger.loggedText()).not.toContain('fulana');
    expect(emailService.sendReminderEmail).toHaveBeenCalledTimes(1);
  });
});

describe('RemindersScheduler delivery', () => {
  const settled = (remindersService: ReturnType<typeof build>['remindersService']) =>
    remindersService.settleClaim.mock.calls.map(([, outcome]) => outcome);

  it('sends an e-mail with the property, the round and its date, then marks it sent', async () => {
    const { remindersService, emailService, deliver } = build();

    await deliver(aReminder());

    expect(emailService.sendReminderEmail).toHaveBeenCalledWith('fulana.ficticia@example.test', {
      userName: 'Fulana Ficticia',
      addressConfirmed: true, // the account's own state: only a confirmed address is mailed
      // What names the property (board E4, choice 15), and no other part of its address.
      property: {
        code: 'A1',
        title: 'Apartamento',
        propertyType: 'Casa',
        address: { neighborhood: 'Centro', city: 'Campinas', state: 'SP' },
      },
      round: { label: '2º Leilão', dateAt: new Date('2026-01-27T13:00:00.000Z') },
      description: 'Bid before noon',
      sendAt: new Date('2026-01-26T13:00:00.000Z'),
      unsubscribe: LINKS,
    });
    expect(remindersService.logNotification).toHaveBeenCalledWith(
      'reminder-1',
      'user-1',
      NotificationChannel.EMAIL,
      'fulana.ficticia@example.test',
      true,
      undefined,
      'mensagem-ficticia-1',
    );
    expect(settled(remindersService)).toEqual([{ kind: 'SENT', move: undefined }]);
  });

  it('BR-008-32, SC-15: a notification log that cannot be written after a successful send never turns it into a failed attempt', async () => {
    const logger = spyOnLogger();
    const { remindersService, deliver } = build();
    remindersService.logNotification.mockRejectedValueOnce(
      new TypeError('fulana.ficticia@example.test'),
    );

    await deliver(aReminder());

    expect(settled(remindersService)).toEqual([{ kind: 'SENT', move: undefined }]);
    expect(logger.loggedText()).toContain('TypeError');
    expect(logger.loggedText()).not.toContain('fulana.ficticia@example.test');
  });

  it('falls back to nulls and an empty code when the auction is gone', async () => {
    const { emailService, deliver } = build();

    await deliver(
      aReminder({
        auction: null,
        description: undefined,
        roundLabel: undefined,
        dateAt: undefined,
      }),
    );

    expect(emailService.sendReminderEmail).toHaveBeenCalledWith('fulana.ficticia@example.test', {
      userName: 'Fulana Ficticia',
      addressConfirmed: true,
      property: { code: '', title: null, propertyType: null, address: null },
      round: null,
      description: null,
      sendAt: new Date('2026-01-26T13:00:00.000Z'),
      unsubscribe: LINKS,
    });
  });

  it('BR-008-12: the unsubscribe link is one for the reminder’s own account and for reminders', async () => {
    const { unsubscribeLinks, deliver } = build();

    await deliver(aReminder({ userId: 'user-2' }));

    expect(unsubscribeLinks.linksFor.mock.calls).toEqual([['user-2', 'reminder']]);
  });

  it('BR-008-12: a server that builds no unsubscribe link sends the reminder without one', async () => {
    const { unsubscribeLinks, emailService, remindersService, deliver } = build();
    unsubscribeLinks.linksFor.mockReturnValue(undefined);

    await deliver(aReminder());

    expect(emailService.sendReminderEmail.mock.calls[0]?.[1]).not.toHaveProperty('unsubscribe');
    expect(settled(remindersService)).toEqual([{ kind: 'SENT', move: undefined }]);
  });

  it('SC-15: a failed send with a link leaves no token in the log or in the delivery record', async () => {
    const logger = spyOnLogger();
    const { emailService, remindersService, deliver } = build();
    emailService.sendReminderEmail.mockRejectedValue(new TypeError(LINKS.pageUrl));

    await deliver(aReminder());

    expect(logger.loggedText()).not.toContain('token-ficticio');
    expect(JSON.stringify(remindersService.logNotification.mock.calls)).not.toContain(
      'token-ficticio',
    );
  });

  it('BR-008-32: a failed e-mail is recorded by its code and released for the next cycle below the cap', async () => {
    const logger = spyOnLogger();
    const { remindersService, emailService, deliver } = build();
    emailService.sendReminderEmail.mockRejectedValue(new TypeError('smtp rejected fulana'));

    await deliver(aReminder({ attempts: 2 }));

    expect(remindersService.logNotification.mock.calls[0]?.slice(4)).toEqual([
      false,
      'TypeError',
      undefined,
    ]);
    // the second attempt failed: 8 minutes before the third (BR-008-30)
    expect(settled(remindersService)).toEqual([
      { kind: 'RELEASE', afterSend: true, nextAttemptAt: after(8) },
    ]);
    expect(logger.loggedText()).toContain('reminder-1 failed');
    expect(logger.loggedText()).not.toContain('fulana');
  });

  it('BR-008-32: a reminder waiting for the send rate keeps its attempt: released, nothing logged as an attempt', async () => {
    const logger = spyOnLogger();
    const { remindersService, emailService, deliver } = build();
    emailService.sendReminderEmail.mockRejectedValue(new TemporaryMailError(MAIL_WAIT_EXCEEDED));
    const claimed = aReminder({ attempts: 3 });

    await deliver(claimed);

    expect(remindersService.mayStillWait).toHaveBeenCalledWith(claimed, undefined);
    expect(settled(remindersService)).toEqual([
      { kind: 'RELEASE', afterSend: false, move: undefined },
    ]);
    expect(remindersService.logNotification).not.toHaveBeenCalled();
    expect(logger.loggedText()).toContain('reminder-1 not sent');
  });

  it('BR-007-18, BR-008-32: waiting for the send rate with a moved date: judged on the new date, which is saved', async () => {
    const { remindersService, emailService, deliver } = build();
    const move = {
      dateAt: new Date('2026-02-03T13:00:00.000Z'),
      sendAt: new Date('2026-02-02T13:00:00.000Z'),
    };
    remindersService.decide.mockReturnValue({ action: 'MOVE', due: true, ...move });
    emailService.sendReminderEmail.mockRejectedValue(new TemporaryMailError(MAIL_WAIT_EXCEEDED));
    const claimed = aReminder();

    await deliver(claimed);

    expect(remindersService.mayStillWait).toHaveBeenCalledWith(claimed, move.dateAt);
    expect(settled(remindersService)).toEqual([{ kind: 'RELEASE', afterSend: false, move }]);
  });

  it('BR-008-32: once it may no longer wait, the wait counts as a failed attempt and is logged', async () => {
    const { remindersService, emailService, deliver } = build();
    emailService.sendReminderEmail.mockRejectedValue(new TemporaryMailError(MAIL_WAIT_EXCEEDED));
    remindersService.mayStillWait.mockReturnValue(false);

    await deliver(aReminder({ attempts: 3 }));

    expect(settled(remindersService)).toEqual([{ kind: 'FAILED', afterSend: true }]);
    expect(remindersService.logNotification.mock.calls[0]?.slice(4)).toEqual([
      false,
      MAIL_WAIT_EXCEEDED,
      undefined,
    ]);
  });

  it.each([
    ['a refusal the server made', new TemporaryMailError('MAIL_RATE_LIMITED')],
    ['a timeout', new TemporaryMailError('ETIMEDOUT')],
    ['a permanent failure', new PermanentMailError('EENVELOPE')],
  ])('BR-008-32: %s uses an attempt as before', async (_what, failure) => {
    const { remindersService, emailService, deliver } = build();
    emailService.sendReminderEmail.mockRejectedValue(failure);

    await deliver(aReminder({ attempts: 2 }));

    expect(settled(remindersService)).toEqual([
      { kind: 'RELEASE', afterSend: true, nextAttemptAt: after(8) },
    ]);
    expect(remindersService.logNotification).toHaveBeenCalledTimes(1);
  });

  it('BR-008-32: a failed e-mail at the cap (REMINDERS_MAX_ATTEMPTS) FAILS the reminder', async () => {
    const { remindersService, emailService, deliver } = build();
    emailService.sendReminderEmail.mockRejectedValue(new TypeError('smtp'));

    await deliver(aReminder({ attempts: 3 }));

    expect(settled(remindersService)).toEqual([{ kind: 'FAILED', afterSend: true }]);
  });

  it('BR-008-32: a claim found again past the cap (crashed senders) fails without a send', async () => {
    const { remindersService, emailService, deliver } = build();

    await deliver(aReminder({ attempts: 4 }));

    expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
    expect(settled(remindersService)).toEqual([{ kind: 'FAILED', afterSend: true }]);
  });

  it('an attempts count that was never stored is the first attempt', async () => {
    const { remindersService, emailService, deliver } = build();
    emailService.sendReminderEmail.mockRejectedValue(new TypeError('smtp'));

    await deliver(aReminder({ attempts: undefined }));

    expect(settled(remindersService)).toEqual([
      { kind: 'RELEASE', afterSend: true, nextAttemptAt: after(2) },
    ]);
  });

  it.each([ReminderCancelReason.PROPERTY_UNAVAILABLE, ReminderCancelReason.DATE_REMOVED])(
    'BR-007-19: a reminder whose property decision is CANCEL (%s) is cancelled with the reason, nothing is sent',
    async (reason) => {
      const { remindersService, emailService, deliver } = build();
      remindersService.decide.mockReturnValue({ action: 'CANCEL', reason });

      await deliver(aReminder());

      expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
      expect(settled(remindersService)).toEqual([{ kind: 'CANCELLED', reason }]);
    },
  );

  it('a date that has passed fails the reminder without a send, the attempt given back', async () => {
    const { remindersService, emailService, deliver } = build();
    remindersService.decide.mockReturnValue({ action: 'FAIL', code: 'DATE_PASSED' });

    await deliver(aReminder());

    expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
    expect(settled(remindersService)).toEqual([{ kind: 'FAILED', afterSend: false }]);
  });

  it('BR-007-18: a date moved ahead releases the reminder with its new date, nothing is sent', async () => {
    const move = {
      dateAt: new Date('2026-02-10T13:00:00.000Z'),
      sendAt: new Date('2026-02-09T13:00:00.000Z'),
    };
    const { remindersService, emailService, deliver } = build();
    remindersService.decide.mockReturnValue({ action: 'MOVE', ...move, due: false });

    await deliver(aReminder());

    expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
    expect(settled(remindersService)).toEqual([{ kind: 'RELEASE', afterSend: false, move }]);
  });

  it('BR-007-18: a date moved with the send time already past is sent now, for the NEW date, and saved', async () => {
    const move = {
      dateAt: new Date('2026-01-29T13:00:00.000Z'),
      sendAt: new Date('2026-01-25T13:00:00.000Z'),
    };
    const { remindersService, emailService, deliver } = build();
    remindersService.decide.mockReturnValue({ action: 'MOVE', ...move, due: true });

    await deliver(aReminder());

    expect(emailService.sendReminderEmail).toHaveBeenCalledWith(
      USER.email,
      expect.objectContaining({ round: { label: '2º Leilão', dateAt: move.dateAt } }),
    );
    expect(settled(remindersService)).toEqual([{ kind: 'SENT', move }]);
  });

  it('a reminder the decision says is not due is released untouched (a send time moved later meanwhile)', async () => {
    const { remindersService, emailService, deliver } = build();
    remindersService.decide.mockReturnValue({ action: 'KEEP', due: false });

    await deliver(aReminder());

    expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
    expect(settled(remindersService)).toEqual([
      { kind: 'RELEASE', afterSend: false, move: undefined },
    ]);
  });

  it.each([false, undefined])(
    'BR-001-04, BR-008-09: nothing is sent to an e-mail the owner never confirmed (emailVerified %s); deferred, and only the id is logged',
    async (emailVerified) => {
      const logger = spyOnLogger();
      const { usersService, remindersService, emailService, deliver } = build();
      usersService.findByIdFull.mockResolvedValue({ ...USER, emailVerified });
      const nextAttemptAt = new Date('2026-01-26T14:00:00.000Z');
      remindersService.decideUnconfirmed.mockReturnValue({ action: 'DEFER', nextAttemptAt });

      await deliver(aReminder());

      expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
      expect(remindersService.logNotification).not.toHaveBeenCalled();
      expect(settled(remindersService)).toEqual([
        { kind: 'RELEASE', afterSend: false, nextAttemptAt, move: undefined },
      ]);
      expect(logger.loggedText()).toContain('reminder-1');
      expect(logger.loggedText()).not.toContain(USER.email); // SC-15
    },
  );

  it('an unconfirmed owner whose date has passed: the reminder FAILS, nothing is sent', async () => {
    const { usersService, remindersService, emailService, deliver } = build();
    usersService.findByIdFull.mockResolvedValue({ ...USER, emailVerified: false });
    remindersService.decideUnconfirmed.mockReturnValue({
      action: 'FAIL',
      code: 'EMAIL_NOT_CONFIRMED',
    });

    await deliver(aReminder());

    expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
    expect(settled(remindersService)).toEqual([{ kind: 'FAILED', afterSend: false }]);
  });

  it('a settle that finds the claim gone is logged, and a settle that throws never stops the run', async () => {
    const logger = spyOnLogger();
    const { remindersService, deliver } = build();
    remindersService.settleClaim.mockResolvedValueOnce(false);
    await deliver(aReminder());
    expect(logger.loggedText()).toContain('claim ended or was replaced');
    expect(logger.loggedText()).toContain('its claim was lost before it was marked');

    remindersService.settleClaim.mockRejectedValueOnce(new TypeError('fulana'));
    await deliver(aReminder());
    expect(logger.loggedText()).toContain('not settled: TypeError');
    expect(logger.loggedText()).not.toContain('fulana');
  });

  it('SPEC-008 BR-008-06: the preference is read at send time, for the reminder event of the owner', async () => {
    const { eligibility, emailService, deliver } = build();

    await deliver(aReminder());

    expect(eligibility.checkByJob).toHaveBeenCalledWith('user-1', 'PROPERTY_DATE_REMINDER');
    expect(emailService.sendReminderEmail).toHaveBeenCalledTimes(1);
  });

  it('SPEC-008 BR-008-06: a due reminder of an account with reminder e-mails off is CANCELLED with the reason, not sent and not logged', async () => {
    const logger = spyOnLogger();
    const { eligibility, remindersService, emailService, deliver } = build();
    eligibility.checkByJob.mockResolvedValue({ send: false, reason: 'PREFERENCE_OFF' });

    await deliver(aReminder());

    expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
    expect(remindersService.logNotification).not.toHaveBeenCalled();
    expect(settled(remindersService)).toEqual([
      { kind: 'CANCELLED', reason: ReminderCancelReason.REMINDER_EMAILS_OFF },
    ]);
    expect(logger.loggedText()).toContain('reminder-1 cancelled');
    expect(logger.loggedText()).not.toContain(USER.email); // SC-15
  });

  it.each(['ACCOUNT_NOT_ACTIVE', 'EMAIL_NOT_CONFIRMED'])(
    'the account changed since it was read (%s): nothing is sent, the claim is released for the next run to decide',
    async (reason) => {
      const { eligibility, remindersService, emailService, deliver } = build();
      eligibility.checkByJob.mockResolvedValue({ send: false, reason });

      await deliver(aReminder());

      expect(emailService.sendReminderEmail).not.toHaveBeenCalled();
      expect(settled(remindersService)).toEqual([
        { kind: 'RELEASE', afterSend: false, move: undefined },
      ]);
    },
  );
});
