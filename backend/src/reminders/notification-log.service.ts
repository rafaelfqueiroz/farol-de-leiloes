// SPEC-008 BR-008-33: what other modules call to record a send attempt in the delivery log (AR-09).
// The reminders scheduler keeps its own path through RemindersService.
import { Injectable, Logger } from '@nestjs/common';
import { jobErrorCode } from '../common/services/job-error-code.js';
import { NotificationLogsRepository } from './notification-logs.repository.js';
import { NotificationChannel } from './schemas/notification-log.schema.js';

/** BR-008-08: the account e-mails that are sent today. */
export type AccountEmailEvent = 'EMAIL_CONFIRMATION' | 'PASSWORD_RECOVERY';

/** One attempt: never the link, the token or the body of the message (SC-15). */
export interface AccountEmailSend {
  readonly eventType: AccountEmailEvent;
  /** The address the message went to: the account's own data (BR-010-08). */
  readonly recipient: string;
  readonly success: boolean;
  /** A stable code of the failure (`logSafeError`), never the provider's message. */
  readonly errorMessage?: string;
}

@Injectable()
export class NotificationLogService {
  private readonly logger = new Logger(NotificationLogService.name);

  constructor(private readonly logs: NotificationLogsRepository) {}

  /**
   * Records one confirmation or recovery send attempt of the account. `accountId` is the id of the
   * account record the e-mail went to, never a value from a request. It never rejects: a log that
   * cannot be written is reported by kind only and changes nothing for the e-mail or its caller.
   */
  async recordAccountEmail(accountId: string, send: AccountEmailSend): Promise<void> {
    try {
      await this.logs.recordAccountEmailByJob(accountId, {
        ...send,
        channel: NotificationChannel.EMAIL,
      });
    } catch (error) {
      this.logger.error(
        `Account e-mail attempt not logged: ${send.eventType} (${jobErrorCode(error)})`,
      );
    }
  }
}
