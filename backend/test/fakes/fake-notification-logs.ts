import type { NotificationLogsRepository } from '../../src/reminders/notification-logs.repository.js';

type Stored = Parameters<NotificationLogsRepository['recordAccountEmailByJob']>[1] & {
  accountId: string;
};

/**
 * TS-03: the slice of `NotificationLogsRepository` that records account e-mail attempts. It can be
 * told to fail (`failWith`) or to never answer (`hang`), as a database in trouble would.
 */
export class FakeNotificationLogsRepository implements Pick<
  NotificationLogsRepository,
  'recordAccountEmailByJob'
> {
  readonly stored: Stored[] = [];
  /** Every call, stored or not. */
  calls = 0;
  failWith: Error | undefined;
  hang = false;

  async recordAccountEmailByJob(
    ...[accountId, attempt]: Parameters<NotificationLogsRepository['recordAccountEmailByJob']>
  ): Promise<void> {
    this.calls += 1;
    if (this.hang) return new Promise<void>(() => undefined);
    if (this.failWith) throw this.failWith;
    this.stored.push({ accountId, ...attempt });
  }
}
