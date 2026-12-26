import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { RemindersService, type ClaimOutcome } from './reminders.service.js';
import { UsersService } from '../users/users.service.js';
import { EmailService } from '../email/email.service.js';
import { JobExecutionService } from '../common/services/job-execution.service.js';
import { RunMode } from '../common/job-execution.js';
import { NotificationChannel } from './schemas/notification-log.schema.js';
import { PopulatedReminder } from './interfaces/reminder.interface.js';
import type { ReminderEmailInput } from '../email/email.service.js';
import { MAIL_WAIT_EXCEEDED, TemporaryMailError } from '../email/mailer.js';
import {
  afterFailedSend,
  DRAIN_BATCH_SIZE,
  DRAIN_BUDGET_SECONDS,
  nextAttemptAfter,
} from './domain/reminder-delivery.js';
import { Clock } from '../common/clock/clock.js';
import type { DueCursor } from './reminders.repository.js';
import { ReminderCancelReason } from './domain/reminder-state.js';
import { NotificationEligibilityService } from '../notifications/notification-eligibility.service.js';
import { UnsubscribeLinks } from '../notifications/unsubscribe-links.js';
import schedulerConfig, { SchedulerConfig } from '../config/scheduler.config.js';
import { logSafeError } from '../common/errors/log-safe-error.js';
import { jobErrorCode } from '../common/services/job-error-code.js';
import { BRASILIA_TIME_ZONE } from '../common/clock/brasilia-time.js';
import { InJobContext } from '../common/observability/job-context.js';

export const REMINDERS_JOB = 'reminders-processor';

/** How one reminder's send ended, as it goes into the delivery log. */
interface SendResult {
  success: boolean;
  errorMessage?: string;
  senderMessageId?: string;
  /** The send never got its turn under the send rate: the server was given nothing. */
  waitingForRate?: boolean;
}

@Injectable()
export class RemindersScheduler implements OnModuleInit {
  private readonly logger = new Logger(RemindersScheduler.name);
  private readonly jobName = REMINDERS_JOB;

  constructor(
    private readonly remindersService: RemindersService,
    private readonly usersService: UsersService,
    private readonly emailService: EmailService,
    private readonly jobExecutionService: JobExecutionService,
    @Inject(schedulerConfig.KEY) private readonly config: SchedulerConfig,
    private readonly eligibility: NotificationEligibilityService,
    private readonly clock: Clock, // AR-24
    private readonly unsubscribeLinks: UnsubscribeLinks,
  ) {}

  async onModuleInit() {
    const { enabled } = this.config.reminders;

    if (!enabled) {
      this.logger.log('Reminders scheduler is disabled (REMINDERS_ENABLED=false)');
      return;
    }

    this.logger.log('Reminders scheduler initialized. Running every minute.');
    // BR-008-12: sending goes on without the key; this says once what the e-mails go without.
    if (!this.unsubscribeLinks.isConfigured()) {
      this.logger.warn(
        'UNSUBSCRIBE_SECRET is not set: reminder e-mails go without the one-click unsubscribe',
      );
    }
  }

  // BR-008-30: every minute. AR-25: the zone is explicit on every cron, even this one.
  @Cron('* * * * *', { timeZone: BRASILIA_TIME_ZONE })
  @InJobContext(REMINDERS_JOB) // AR-46
  async processReminders() {
    const { enabled } = this.config.reminders;

    if (!enabled) {
      return;
    }

    try {
      // An exception to AR-03, which asks every run to be recorded: at one run a minute, recording the
      // empty ones would add 1,440 rows a day that say nothing. A run that found something due is.
      if (await this.drain()) {
        await this.jobExecutionService.recordExecution(this.jobName, RunMode.AUTO);
      }
    } catch (error) {
      this.logger.error(`Failed to process reminders: ${jobErrorCode(error)}`);
    }
  }

  /**
   * BR-008-30: works through what is due, batch by batch, for at most `DRAIN_BUDGET_SECONDS`. Each
   * batch is read after the last reminder of the one before, so one that could not be handled is
   * not read again in the same run. Answers whether anything was due.
   */
  private async drain(): Promise<boolean> {
    const deadline = this.clock.now().getTime() + DRAIN_BUDGET_SECONDS * 1000;
    let after: DueCursor | undefined;
    let found = false;
    for (;;) {
      const batch = await this.remindersService.getDueReminders(DRAIN_BATCH_SIZE, after);
      if (batch.length === 0) return found;
      found = true;
      this.logger.log(`Processing ${batch.length} due reminders`);
      for (const reminder of batch) {
        if (this.clock.now().getTime() >= deadline) return found;
        await this.processReminder(reminder);
      }
      const last = batch[batch.length - 1];
      if (batch.length < DRAIN_BATCH_SIZE || !last) return found;
      after = { sendAt: last.sendAt, _id: last._id };
    }
  }

  /**
   * One reminder of the due batch (#157). The batch is only a list of candidates. The OWNER is read
   * first, from the batch row's `userId` (it never changes), and only then is the reminder CLAIMED in
   * one conditional write (SENDING, a lease, a token), on the due query's own condition: SCHEDULED,
   * or SENDING under a lease that has passed, with `sendAt` at or before now and not deferred
   * (`nextAttemptAt`). So an account found active here has already had its due reminders cancelled
   * by a reactivation (BR-009-17), and a reminder cancelled, deleted, re-timed or claimed by another
   * run since the batch was read is simply not claimed; two overlapping runs send once. A claim that is not settled (the process died) expires with its lease and the
   * reminder is retried. Everything after the claim reads current data (TS-18).
   */
  private async processReminder(due: Pick<PopulatedReminder, '_id' | 'userId'>): Promise<void> {
    const reminderId = due._id.toString();
    let user: Awaited<ReturnType<UsersService['findByIdFull']>>;
    try {
      user = await this.usersService.findByIdFull(due.userId.toString());
    } catch (error) {
      this.logger.error(
        `Error reading the owner of reminder ${reminderId}: ${jobErrorCode(error)}`,
      );
      return; // nothing claimed yet: the reminder stays due for the next run
    }
    let claimed: PopulatedReminder | null;
    try {
      claimed = await this.remindersService.claimDue(reminderId);
    } catch (error) {
      this.logger.error(`Error claiming reminder ${reminderId}: ${jobErrorCode(error)}`);
      return;
    }
    if (!claimed) {
      this.logger.log(
        `Reminder ${reminderId} not sent: it is no longer due or another run holds it`,
      );
      return;
    }
    try {
      await this.deliver(claimed, user);
    } catch (error) {
      this.logger.error(`Error processing reminder ${reminderId}: ${jobErrorCode(error)}`);
      // Unknown failure after the claim: count it as a failed attempt (BR-008-32), so a reminder
      // that always breaks the delivery ends FAILED instead of being claimed for ever.
      await this.settle(claimed, this.afterFailure(claimed, true));
    }
  }

  private async deliver(
    claimed: PopulatedReminder,
    user: Awaited<ReturnType<UsersService['findByIdFull']>>,
  ): Promise<void> {
    const id = claimed._id.toString();
    if (!user) {
      // The account is gone for good (never comes back): the reminder can never be sent.
      await this.settle(claimed, { kind: 'CANCELLED', reason: null });
      this.logger.warn(`Reminder ${id} cancelled, not sent: the account is gone`);
      return;
    }
    // SPEC-010 BR-010-14 / BR-001-16, SPEC-009 BR-009-15, BR-009-17: nothing is sent to an account
    // that is not active, and a reminder found DUE for one is CANCELLED, whatever the status: a
    // closed account never comes back, and a deactivated one's reminder whose time has passed must
    // never be sent late after a reactivation and must not stay in the due window, re-read every run,
    // where it would crowd out other accounts' reminders. A reminder not yet due is untouched.
    if ((user.status ?? 'active') !== 'active') {
      await this.settle(claimed, { kind: 'CANCELLED', reason: null });
      this.logger.warn(`Reminder ${id} cancelled, not sent: the account is not active`);
      return;
    }

    // BR-007-18, BR-007-19, AC "no e-mail for a property that left": the property as it is now.
    const decision = this.remindersService.decide(claimed, claimed.auction);
    if (decision.action === 'CANCEL') {
      await this.settle(claimed, { kind: 'CANCELLED', reason: decision.reason });
      this.logger.warn(`Reminder ${id} cancelled, not sent: ${decision.reason}`);
      return;
    }
    if (decision.action === 'FAIL') {
      await this.settle(claimed, { kind: 'FAILED', afterSend: false });
      this.logger.warn(`Reminder ${id} failed, not sent: ${decision.code}`);
      return;
    }
    const move =
      decision.action === 'MOVE' ? { dateAt: decision.dateAt, sendAt: decision.sendAt } : undefined;
    if (!decision.due) {
      // The date moved and the new send time is still ahead: back to SCHEDULED for its new time.
      await this.settle(claimed, { kind: 'RELEASE', afterSend: false, move });
      this.logger.log(`Reminder ${id} rescheduled: its date moved`);
      return;
    }

    // BR-001-04, BR-008-09: an unconfirmed account receives no notifications other than account
    // ones, and only a confirmed address is mailed. The reminder is deferred (it leaves the due
    // batch for an hour, so unconfirmed owners never crowd out the others) until it is useless.
    if (user.emailVerified !== true) {
      const outcome = this.remindersService.decideUnconfirmed(claimed, move?.dateAt);
      if (outcome.action === 'FAIL') {
        await this.settle(claimed, { kind: 'FAILED', afterSend: false });
        this.logger.warn(`Reminder ${id} failed, not sent: ${outcome.code}`);
      } else {
        await this.settle(claimed, {
          kind: 'RELEASE',
          afterSend: false,
          nextAttemptAt: outcome.nextAttemptAt,
          move,
        });
        this.logger.warn(`Reminder ${id} not sent: the account's e-mail is not confirmed`);
      }
      return;
    }

    // BR-008-32: a claim found again after enough crashed attempts is not sent a fourth time.
    if (claimed.attempts !== undefined && claimed.attempts > this.config.reminders.maxAttempts) {
      await this.settle(claimed, { kind: 'FAILED', afterSend: true });
      this.logger.error(`Reminder ${id} failed: MAX_ATTEMPTS`);
      return;
    }

    // SPEC-008 BR-008-06: the preference as it is now, read after the claim (BR-007-21).
    const recipient = await this.eligibility.checkByJob(
      String(claimed.userId),
      'PROPERTY_DATE_REMINDER',
    );
    if (!recipient.send) {
      if (recipient.reason === 'PREFERENCE_OFF') {
        await this.settle(claimed, {
          kind: 'CANCELLED',
          reason: ReminderCancelReason.REMINDER_EMAILS_OFF,
        });
        this.logger.warn(`Reminder ${id} cancelled, not sent: reminder e-mails are off`);
        return;
      }
      // The account changed since it was read above: send nothing and let the next run decide.
      await this.settle(claimed, { kind: 'RELEASE', afterSend: false, move });
      this.logger.warn(`Reminder ${id} not sent: ${recipient.reason}`);
      return;
    }

    // SPEC-007 DL-007-05: delivery is by e-mail; the per-reminder channel is gone.
    const result = await this.sendEmailReminder(user, claimed, move?.dateAt);

    // BR-008-32: waiting for the send rate is no attempt. The reminder goes back for the next
    // cycle, with nothing in the delivery log (BR-008-33 records attempts), for as long as it may
    // still wait; after that it counts like any failed send.
    if (result.waitingForRate && this.remindersService.mayStillWait(claimed, move?.dateAt)) {
      await this.settle(claimed, { kind: 'RELEASE', afterSend: false, move });
      this.logger.warn(`Reminder ${id} not sent: waiting for the send rate`);
      return;
    }

    // The outcome is settled FIRST and the attempt logged after, on its own: a notification log that
    // cannot be written (BR-008-32) must never turn a send that happened into a failed attempt, which
    // would be released and mailed again.
    if (result.success) {
      const settled = await this.settle(claimed, { kind: 'SENT', move });
      this.logger.log(
        settled
          ? `Reminder ${id} sent successfully via ${NotificationChannel.EMAIL}`
          : `Reminder ${id} sent, but its claim was lost before it was marked`,
      );
    } else {
      this.logger.error(`Reminder ${id} failed: ${result.errorMessage}`);
      await this.settle(claimed, this.afterFailure(claimed, true));
    }
    await this.recordAttempt(id, user, result);
  }

  /** Logs the attempt in `notificationlogs`; a failure is logged by code only (SC-15) and never thrown. */
  private async recordAttempt(
    id: string,
    user: { _id: unknown; email: string },
    result: SendResult,
  ): Promise<void> {
    try {
      await this.remindersService.logNotification(
        id,
        String(user._id),
        NotificationChannel.EMAIL,
        user.email,
        result.success,
        result.errorMessage,
        result.senderMessageId,
      );
    } catch (error) {
      this.logger.error(`Reminder ${id} attempt not logged: ${jobErrorCode(error)}`);
    }
  }

  /** BR-008-32: a failed attempt is retried after a short wait until the cap, then the reminder fails. */
  private afterFailure(claimed: PopulatedReminder, afterSend: boolean): ClaimOutcome {
    const attempts = claimed.attempts ?? 1;
    return afterFailedSend(attempts, this.config.reminders.maxAttempts) === 'FAIL'
      ? { kind: 'FAILED', afterSend }
      : { kind: 'RELEASE', afterSend, nextAttemptAt: nextAttemptAfter(attempts, this.clock.now()) };
  }

  /** Ends the claim; never throws (the lease expires if this cannot be written). */
  private async settle(claimed: PopulatedReminder, outcome: ClaimOutcome): Promise<boolean> {
    try {
      const applied = await this.remindersService.settleClaim(claimed, outcome);
      if (!applied) {
        this.logger.warn(`Reminder ${claimed._id} left as it is: its claim ended or was replaced`);
      }
      return applied;
    } catch (error) {
      this.logger.error(`Reminder ${claimed._id} not settled: ${jobErrorCode(error)}`);
      return false;
    }
  }

  private async sendEmailReminder(
    user: { name: string; email: string; emailVerified?: boolean },
    reminder: PopulatedReminder,
    movedDateAt: Date | undefined,
  ): Promise<SendResult> {
    const auction = reminder.auction;
    try {
      // BR-007-13, BR-003-23: the round's label and its date travel together, shown in Brasília time.
      const dateAt = movedDateAt ?? reminder.dateAt ?? null;
      const round =
        reminder.roundLabel != null && dateAt ? { label: reminder.roundLabel, dateAt } : null;
      // BR-008-12: a link of the reminder's own account, for reminder e-mails; none without a key.
      const unsubscribe = this.unsubscribeLinks.linksFor(String(reminder.userId), 'reminder');
      const payload: ReminderEmailInput = {
        userName: user.name,
        addressConfirmed: user.emailVerified === true,
        // What names the property and nothing else of it (board E4, choice 15).
        property: {
          code: auction?.code ?? '',
          title: auction?.title ?? null,
          propertyType: auction?.propertyType ?? null,
          address: auction?.address
            ? {
                neighborhood: auction.address.neighborhood,
                city: auction.address.city,
                state: auction.address.state,
              }
            : null,
        },
        round,
        description: reminder.description ?? null,
        sendAt: reminder.sendAt,
        ...(unsubscribe ? { unsubscribe } : {}),
      };

      const receipt = await this.emailService.sendReminderEmail(user.email, payload);
      return { success: true, senderMessageId: receipt.messageId };
    } catch (error) {
      return {
        success: false,
        errorMessage: logSafeError(error), // SC-15: SMTP errors quote addresses
        waitingForRate: error instanceof TemporaryMailError && error.code === MAIL_WAIT_EXCEEDED,
      };
    }
  }
}
