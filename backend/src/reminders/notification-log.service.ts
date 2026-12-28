// SPEC-008 BR-008-33: the one way to record a send attempt in the delivery log (AR-09): the
// reminders scheduler (through RemindersService), the account e-mails and the daily digest write
// here.
import { Injectable, Logger } from '@nestjs/common';
import { jobErrorCode } from '../common/services/job-error-code.js';
import {
  type DeliveryAttempt,
  NotificationLogsRepository,
} from './notification-logs.repository.js';
import { NotificationChannel } from './schemas/notification-log.schema.js';

/** BR-008-08, BR-008-33: the e-mails to an account that deliver no reminder. */
export type AccountEmailEvent =
  'EMAIL_CONFIRMATION' | 'PASSWORD_RECOVERY' | 'OFFICE_OWNERSHIP_REQUEST' | 'DAILY_DIGEST';

/** One attempt: never the link, the token or the body of the message (SC-15). */
export type AccountEmailSend = {
  readonly eventType: AccountEmailEvent;
  /** The address the message went to: the account's own data (BR-010-08). */
  readonly recipient: string;
} & (
  | { readonly success: true; readonly senderMessageId?: string }
  /** `error` is what the send rejected with; only a code taken from it is stored. */
  | { readonly success: false; readonly error: unknown }
);

const FAILURE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * SC-15: what is stored, and exported, for a failed send. The error's `code` only when it is shaped
 * like one (EAUTH, ETIMEDOUT, ERR_*): a provider may put free text there, an address included.
 * Otherwise the error's class name when that is safe, else UNKNOWN_ERROR.
 */
function failureCode(error: unknown): string {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  if (typeof code === 'string' && FAILURE_CODE.test(code)) return code;
  return jobErrorCode(error);
}

@Injectable()
export class NotificationLogService {
  private readonly logger = new Logger(NotificationLogService.name);

  constructor(private readonly logs: NotificationLogsRepository) {}

  /**
   * AR-12 / BR-002-29: JOB ONLY. Records a reminder's delivery for the account the reminder belongs
   * to, as given. It rejects when the write fails: the scheduler reports that itself.
   */
  recordReminderDeliveryByJob(accountId: string, attempt: DeliveryAttempt): Promise<void> {
    return this.logs.recordDeliveryByJob(accountId, attempt);
  }

  /**
   * AR-12: records one send attempt of an e-mail of `AccountEmailEvent`. Called by the server with an
   * account's own id (that of the record the e-mail went to), never one from a request; the marker
   * keeps controllers off it. It never rejects: a log that cannot be written is reported by kind
   * only and changes nothing for the e-mail or its caller.
   */
  async recordAccountEmailByJob(accountId: string, send: AccountEmailSend): Promise<void> {
    try {
      await this.logs.recordAccountEmailByJob(accountId, {
        eventType: send.eventType,
        recipient: send.recipient,
        channel: NotificationChannel.EMAIL,
        success: send.success,
        errorMessage: send.success ? undefined : failureCode(send.error),
        senderMessageId: send.success ? send.senderMessageId : undefined,
      });
    } catch (error) {
      this.logger.error(
        `Account e-mail attempt not logged: ${send.eventType} (${jobErrorCode(error)})`,
      );
    }
  }
}
