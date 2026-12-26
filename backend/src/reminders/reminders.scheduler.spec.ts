import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';
import { RemindersScheduler } from './reminders.scheduler.js';
import { PopulatedReminder } from './interfaces/reminder.interface.js';

type SchedulerDeps = ConstructorParameters<typeof RemindersScheduler>;

describe('RemindersScheduler.processReminder', () => {
  function build() {
    const remindersService = {
      logNotification: vi.fn(),
      claimDue: vi.fn(),
      decide: vi.fn().mockReturnValue({ action: 'KEEP', due: true }),
      decideUnconfirmed: vi.fn(),
      settleClaim: vi.fn().mockResolvedValue(true),
    };
    const usersService = {
      findByIdFull: vi.fn().mockResolvedValue({
        _id: 'user-1',
        name: 'Test User',
        email: 'user@example.test',
        emailVerified: true,
      }),
    };
    const emailService = { sendReminderEmail: vi.fn().mockResolvedValue({}) };
    const scheduler = new RemindersScheduler(
      remindersService as unknown as SchedulerDeps[0],
      usersService as unknown as SchedulerDeps[1],
      emailService as unknown as SchedulerDeps[2],
      {} as SchedulerDeps[3],
      { reminders: { enabled: true, maxAttempts: 3 } } as SchedulerDeps[4],
      { checkByJob: vi.fn().mockResolvedValue({ send: true }) } as unknown as SchedulerDeps[5],
      new FakeClock(),
      { linksFor: vi.fn() } as unknown as SchedulerDeps[7],
    );
    return { scheduler, remindersService, usersService, emailService };
  }

  afterEach(() => vi.restoreAllMocks());

  // SC-15: SMTP errors quote the recipient, so neither the log nor the stored notification record
  // carries a message, only a stable code.
  it('records and logs a delivery failure by code, never by its message', async () => {
    const logger = spyOnLogger();
    const { scheduler, remindersService, usersService, emailService } = build();
    usersService.findByIdFull.mockResolvedValue({
      _id: 'user-1',
      name: 'Fulana Ficticia',
      email: 'fulana.ficticia@example.test',
      emailVerified: true,
    });
    emailService.sendReminderEmail.mockRejectedValue(
      new TypeError('rejected fulana.ficticia@example.test'),
    );
    const reminder = {
      _id: 'reminder-1',
      userId: 'user-1',
      auction: null,
    } as unknown as PopulatedReminder;

    remindersService.claimDue.mockResolvedValue(reminder);

    await scheduler['processReminder'](reminder);

    expect(remindersService.logNotification.mock.calls[0]?.slice(4)).toEqual([
      false,
      'TypeError',
      undefined,
    ]);
    expect(logger.loggedText()).toContain('TypeError');
    expectNoneLogged(logger.loggedText(), ['fulana.ficticia@example.test']);
  });

  const due = { _id: 'reminder-1', userId: 'user-1', attempts: 1 } as unknown as PopulatedReminder;

  it('logs an owner that cannot be read by its class, not its message, and claims nothing', async () => {
    const logger = spyOnLogger();
    const { scheduler, usersService, remindersService } = build();
    usersService.findByIdFull.mockRejectedValue(new TypeError('fulana.ficticia@example.test'));

    await scheduler['processReminder'](due);

    expect(remindersService.claimDue).not.toHaveBeenCalled();
    expect(logger.loggedText()).toContain('TypeError');
    expectNoneLogged(logger.loggedText(), ['fulana.ficticia@example.test']);
  });

  it('logs an unexpected error after the claim by its class and counts it as a failed attempt', async () => {
    const logger = spyOnLogger();
    const { scheduler, remindersService } = build();
    remindersService.claimDue.mockResolvedValue(due);
    remindersService.decide.mockImplementation(() => {
      throw new TypeError('fulana.ficticia@example.test');
    });

    await scheduler['processReminder'](due);

    expect(remindersService.settleClaim).toHaveBeenCalledWith(due, {
      kind: 'RELEASE',
      afterSend: true,
      nextAttemptAt: new Date('2026-01-15T12:02:00.000Z'),
    });
    expect(logger.loggedText()).toContain('TypeError');
    expectNoneLogged(logger.loggedText(), ['fulana.ficticia@example.test']);
  });
});

describe('RemindersScheduler.onModuleInit without the unsubscribe key', () => {
  function build(enabled: boolean, keySet: boolean) {
    const none = {};
    return new RemindersScheduler(
      none as SchedulerDeps[0],
      none as SchedulerDeps[1],
      none as SchedulerDeps[2],
      none as SchedulerDeps[3],
      { reminders: { enabled, maxAttempts: 3 } } as SchedulerDeps[4],
      none as SchedulerDeps[5],
      new FakeClock(),
      { isConfigured: () => keySet } as unknown as SchedulerDeps[7],
    );
  }

  const spyOnWarn = () => vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

  afterEach(() => vi.restoreAllMocks());

  // BR-008-12: the job still sends, so the operator is told once what the e-mails go without.
  it('warns once, naming the variable, when the job is on and the key is not set', async () => {
    const warn = spyOnWarn();

    await build(true, false).onModuleInit();

    expect(warn.mock.calls).toEqual([
      ['UNSUBSCRIBE_SECRET is not set: reminder e-mails go without the one-click unsubscribe'],
    ]);
  });

  it.each([
    ['the key is set', true, true],
    ['the job is off', false, false],
  ])('does not warn when %s', async (_case, enabled, keySet) => {
    const warn = spyOnWarn();

    await build(enabled, keySet).onModuleInit();

    expect(warn).not.toHaveBeenCalled();
  });
});
