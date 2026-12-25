// SPEC-008 BR-008-33: a reminder's attempt passes through the service as the reminders built it.
import { describe, expect, it, vi } from 'vitest';
import { NotificationLogService } from './notification-log.service.js';
import type { NotificationLogsRepository } from './notification-logs.repository.js';
import { NotificationChannel } from './schemas/notification-log.schema.js';

const ACCOUNT = '64b000000000000000000001';
const attempt = {
  reminderId: '64b000000000000000000002',
  eventType: 'PROPERTY_DATE_REMINDER',
  channel: NotificationChannel.SMS,
  recipient: '+5500000000000',
  success: false,
  errorMessage: '21211',
};

function build(recordDeliveryByJob = vi.fn().mockResolvedValue(undefined)) {
  const repository = { recordDeliveryByJob } as unknown as NotificationLogsRepository;
  return { service: new NotificationLogService(repository), recordDeliveryByJob };
}

describe('NotificationLogService.recordReminderDeliveryByJob', () => {
  it('records the attempt unchanged under the reminder’s account (BR-002-29)', async () => {
    const { service, recordDeliveryByJob } = build();

    await service.recordReminderDeliveryByJob(ACCOUNT, attempt);

    expect(recordDeliveryByJob).toHaveBeenCalledExactlyOnceWith(ACCOUNT, attempt);
  });

  it('lets a write failure reach the scheduler, which reports it', async () => {
    const { service } = build(vi.fn().mockRejectedValue(new Error('down')));

    await expect(service.recordReminderDeliveryByJob(ACCOUNT, attempt)).rejects.toThrow('down');
  });
});

describe('NotificationLogService.recordAccountEmailByJob', () => {
  it('SPEC-008 BR-008-33: keeps the sender’s message id of a send that was accepted', async () => {
    const recordAccountEmailByJob = vi.fn().mockResolvedValue(undefined);
    const service = new NotificationLogService({
      recordAccountEmailByJob,
    } as unknown as NotificationLogsRepository);

    await service.recordAccountEmailByJob(ACCOUNT, {
      eventType: 'EMAIL_CONFIRMATION',
      recipient: 'fulana.ficticia@example.test',
      success: true,
      senderMessageId: 'mensagem-ficticia-1',
    });

    expect(recordAccountEmailByJob).toHaveBeenCalledExactlyOnceWith(
      ACCOUNT,
      expect.objectContaining({ success: true, senderMessageId: 'mensagem-ficticia-1' }),
    );
  });
});
