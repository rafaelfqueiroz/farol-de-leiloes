// AR-08: the only file that touches the notification log model. A log is the account's own data
// (SPEC-002 BR-002-02), written by the reminders scheduler for the account of the reminder it
// delivered (BR-002-29) and, for the account e-mails, for the account the e-mail went to (SPEC-008
// BR-008-33); no API reads it except the account's own data export. The writes are named methods
// that take no request context (AR-12).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import { AccountScopedRepository } from '../access/account-scoped.repository.js';
import type { AccessContext } from '../access/access-context.js';
import { NotificationLog, type NotificationChannel } from './schemas/notification-log.schema.js';

/** One delivery attempt, as stored. */
export interface NotificationLogRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /** Absent on an attempt that is no reminder (SPEC-008, AR-28). */
  reminderId?: Types.ObjectId;
  /** SPEC-008 BR-008-33; absent on rows written before the field. */
  eventType?: string;
  channel: NotificationChannel;
  recipient: string;
  success: boolean;
  errorMessage?: string;
  senderMessageId?: string;
  createdAt?: Date;
}

/** What the scheduler records for one attempt. */
export interface DeliveryAttempt {
  reminderId: string;
  /** SPEC-008 BR-008-33: the notification event the attempt was for. */
  eventType?: string;
  channel: NotificationChannel;
  recipient: string;
  success: boolean;
  errorMessage?: string;
  /** SPEC-008 BR-008-33: the sender's message id of an accepted message. */
  senderMessageId?: string;
}

/** SPEC-008 BR-008-33: one attempt of an account e-mail: it delivers no reminder. */
export type AccountEmailAttempt = Omit<DeliveryAttempt, 'reminderId' | 'eventType'> & {
  eventType: string;
};

@Injectable()
export class NotificationLogsRepository extends AccountScopedRepository<NotificationLogRecord> {
  constructor(@InjectModel(NotificationLog.name) model: Model<NotificationLog>) {
    super(model as unknown as Model<NotificationLogRecord>);
  }

  /** SPEC-010 BR-010-08: every delivery attempt to the account, newest first, for the export. */
  findAllForExport(
    ctx: AccessContext,
    limit?: number,
  ): Promise<{ items: NotificationLogRecord[]; total: number }> {
    return this.findPagedForExport(ctx, { createdAt: -1, _id: -1 }, limit);
  }

  /**
   * AR-12 / AR-31 / SPEC-010 BR-010-15: JOB ONLY. Deletes every delivery log of one closed account
   * (each holds the address or phone the message went to); idempotent. Never from a request.
   */
  purgeAccountByJob(accountId: string): Promise<number> {
    return this.deleteAllOfAccountByJob(accountId);
  }

  /**
   * AR-12 / BR-002-29: the scheduler records a delivery for the account the reminder belongs to,
   * the one it read from that same reminder.
   */
  async recordDeliveryByJob(accountId: string, attempt: DeliveryAttempt): Promise<void> {
    await this.createForAccountByJob(accountId, {
      reminderId: new Types.ObjectId(attempt.reminderId),
      eventType: attempt.eventType,
      channel: attempt.channel,
      recipient: attempt.recipient,
      success: attempt.success,
      errorMessage: attempt.errorMessage,
      senderMessageId: attempt.senderMessageId,
    });
  }

  /**
   * AR-12 / BR-008-33: records a confirmation or password-recovery attempt under the account the
   * e-mail went to, the id read from that account's own record, never from request input.
   */
  async recordAccountEmailByJob(accountId: string, attempt: AccountEmailAttempt): Promise<void> {
    await this.createForAccountByJob(accountId, {
      eventType: attempt.eventType,
      channel: attempt.channel,
      recipient: attempt.recipient,
      success: attempt.success,
      errorMessage: attempt.errorMessage,
      senderMessageId: attempt.senderMessageId,
    });
  }
}
