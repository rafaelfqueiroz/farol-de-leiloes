import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';
import { RemindersScheduler } from './reminders.scheduler.js';
import { ReminderChannel } from './schemas/reminder.schema.js';
import { PopulatedReminder } from './interfaces/reminder.interface.js';

type SchedulerDeps = ConstructorParameters<typeof RemindersScheduler>;

describe('RemindersScheduler.processReminder', () => {
  function build() {
    const remindersService = {
      logNotification: vi.fn(),
      markAsSent: vi.fn(),
      findStillDue: vi.fn(),
    };
    const usersService = {
      findByIdFull: vi.fn().mockResolvedValue({
        _id: 'user-1',
        name: 'Test User',
        email: 'user@example.test',
        emailVerified: true,
      }),
    };
    const emailService = { sendReminderEmail: vi.fn() };
    const scheduler = new RemindersScheduler(
      remindersService as unknown as SchedulerDeps[0],
      usersService as unknown as SchedulerDeps[1],
      emailService as unknown as SchedulerDeps[2],
      {} as SchedulerDeps[3],
      {} as SchedulerDeps[4],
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
      channel: ReminderChannel.EMAIL,
      auction: null,
    } as unknown as PopulatedReminder;

    remindersService.findStillDue.mockResolvedValue(reminder);

    await scheduler['processReminder'](reminder);

    expect(remindersService.logNotification.mock.calls[0]?.slice(4)).toEqual([false, 'TypeError']);
    expect(logger.loggedText()).toContain('TypeError');
    expectNoneLogged(logger.loggedText(), ['fulana.ficticia@example.test']);
  });

  it('logs an unexpected error by its class, not its message', async () => {
    const logger = spyOnLogger();
    const { scheduler, usersService } = build();
    usersService.findByIdFull.mockRejectedValue(new TypeError('fulana.ficticia@example.test'));

    await scheduler['processReminder']({
      _id: 'reminder-1',
      userId: 'user-1',
    } as unknown as PopulatedReminder);

    expect(logger.loggedText()).toContain('TypeError');
    expectNoneLogged(logger.loggedText(), ['fulana.ficticia@example.test']);
  });
});
