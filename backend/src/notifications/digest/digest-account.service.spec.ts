// SPEC-008 BR-008-23..28, BR-008-31..33 (#8): the order of one account's digest: claim, compose,
// renew, send, commit, log, and what each failure leaves. Fakes only (TS-03, TS-06, TS-07); the same
// against MongoDB is test/integration/digest-job.spec.ts.
import type { Connection } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../test/fakes/fake-clock.js';
import { FakeEmailSender } from '../../../test/fakes/fake-email-sender.js';
import type { AuctionsService } from '../../auctions/auctions.service.js';
import type { PropertyChangeService } from '../../auctions/changes/property-change.service.js';
import type { EmailService } from '../../email/email.service.js';
import { PermanentMailError, TemporaryMailError } from '../../email/mailer.js';
import type { NotificationLogService } from '../../reminders/notification-log.service.js';
import type { SavedFilterAlertsJobWriter } from '../../saved-filters/saved-filter-alerts-job-writer.service.js';
import type { UsersService } from '../../users/users.service.js';
import { DIGEST_COMMIT_RETRIES, DigestAccountService } from './digest-account.service.js';
import type { Composition, DigestComposer } from './digest-composer.service.js';
import type { DigestDeliveriesRepository } from './digest-deliveries.repository.js';
import type { DigestRunRecord, DigestRunsRepository } from './digest-runs.repository.js';

const ID = '64b000000000000000000001';
const NOW = new Date('2099-01-16T10:00:00.000Z');
const UP_TO = new Date('2099-01-16T09:40:00.000Z');
const run = (kind: 'SEND' | 'PRIME' = 'SEND') =>
  ({ kind, day: '2099-01-16', upTo: UP_TO, importRunId: null }) as DigestRunRecord;
const memory = {
  filterId: 'f1',
  baselineAt: NOW,
  memory: { knownCodes: ['A'], unfollowedCodes: [] },
};
const message = { subject: 's', html: 'h', text: 't', unsubscribeUrl: 'u' };
const toSend: Composition = {
  eligible: true,
  message,
  memories: [memory],
  memoriesIfNotSent: [],
};
const user = { email: 'fulana.ficticia@example.test', status: 'active', emailVerified: true };

function build({ row = {}, composition = toSend } = {}) {
  const deliveries = {
    claimByJob: vi.fn().mockResolvedValue({ attempts: 1, failedDays: 0, cutoffAt: null, ...row }),
    renewLeaseByJob: vi.fn().mockResolvedValue(true),
    completeByJob: vi.fn().mockResolvedValue(true),
    retryByJob: vi.fn().mockResolvedValue(true),
    failByJob: vi.fn().mockResolvedValue(true),
    closePendingByJob: vi.fn().mockResolvedValue(true),
  };
  const composer = {
    compose: vi.fn().mockResolvedValue(composition),
    canReceive: vi.fn().mockResolvedValue(true),
  };
  const users = { findById: vi.fn().mockResolvedValue(user) };
  const email = new FakeEmailSender();
  const log = { recordAccountEmailByJob: vi.fn() };
  const memories = { saveByJob: vi.fn() };
  const connection = {
    transaction: vi.fn(async (work: (session: object) => Promise<void>) => work({})),
  };
  const service = new DigestAccountService(
    deliveries as unknown as DigestDeliveriesRepository,
    { findLatestPrime: vi.fn() } as unknown as DigestRunsRepository,
    composer as unknown as DigestComposer,
    users as unknown as UsersService,
    email as unknown as EmailService,
    log as unknown as NotificationLogService,
    memories as unknown as SavedFilterAlertsJobWriter,
    {} as PropertyChangeService,
    {} as AuctionsService,
    new FakeClock(NOW),
    connection as unknown as Connection,
  );
  const deliver = (kind: 'SEND' | 'PRIME' = 'SEND') =>
    service.deliver(ID, run(kind), service.changeWindow(null, UP_TO));
  return { deliver, deliveries, composer, users, email, log, memories, connection };
}

describe('DigestAccountService.deliver', () => {
  it.each([[null], [{ ...user, status: 'closed' }]])(
    'claims nothing for an unknown or closed account, and settles what was left pending',
    async (account) => {
      const { deliver, users, deliveries } = build();
      users.findById.mockResolvedValue(account);

      await expect(deliver()).resolves.toBe('SKIPPED');

      expect(deliveries.claimByJob).not.toHaveBeenCalled();
      expect(deliveries.closePendingByJob).toHaveBeenCalledExactlyOnceWith(ID, NOW);
    },
  );

  it('BR-008-28: without the claim, composes and sends nothing', async () => {
    const { deliver, deliveries, composer } = build();
    deliveries.claimByJob.mockResolvedValue(null);

    await expect(deliver()).resolves.toBe('NOT_CLAIMED');

    expect(composer.compose).not.toHaveBeenCalled();
  });

  it('sends, commits the row with each filter’s memory, then logs', async () => {
    const { deliver, deliveries, email, memories, log } = build();

    await expect(deliver()).resolves.toBe('SENT');

    expect(email.digestEmails).toEqual([{ email: user.email, message }]);
    expect(deliveries.completeByJob).toHaveBeenCalledWith(
      ID,
      expect.any(String),
      { outcome: 'SENT', cutoffAt: UP_TO, day: '2099-01-16' },
      {},
    );
    expect(memories.saveByJob).toHaveBeenCalledWith({}, ID, 'f1', NOW, memory.memory);
    expect(log.recordAccountEmailByJob).toHaveBeenCalledWith(ID, {
      eventType: 'DAILY_DIGEST',
      recipient: user.email,
      success: true,
      senderMessageId: undefined,
    });
  });

  it('DL-008-05: a first run records, sends nothing and leaves the day free', async () => {
    const { deliver, deliveries, email } = build({
      composition: { ...toSend, eligible: false, message: null },
    });

    await expect(deliver('PRIME')).resolves.toBe('PRIMED');

    expect(email.digestEmails).toEqual([]);
    expect(deliveries.completeByJob.mock.calls[0]?.[2]).toEqual({
      outcome: 'PRIMED',
      cutoffAt: UP_TO,
      day: null,
    });
  });

  it.each([
    [true, 'EMPTY'],
    [false, 'NOT_ELIGIBLE'],
  ])('BR-008-26: with no message (eligible: %s) ends as %s', async (eligible, outcome) => {
    const { deliver, email, log } = build({
      composition: { ...toSend, eligible, message: null, memories: [] },
    });

    await expect(deliver()).resolves.toBe(outcome);

    expect(email.digestEmails).toEqual([]);
    expect(log.recordAccountEmailByJob).not.toHaveBeenCalled();
  });

  it('sends nothing when the lease was lost', async () => {
    const { deliver, deliveries, email } = build();
    deliveries.renewLeaseByJob.mockResolvedValue(false);

    await expect(deliver()).resolves.toBe('LOST');

    expect(email.digestEmails).toEqual([]);
  });

  it.each([[null], [{ ...user, status: 'deactivated' }], [{ ...user, emailVerified: false }]])(
    'BR-008-10: an account that stopped being writable at the send gets nothing',
    async (now) => {
      const { deliver, users, email } = build();
      users.findById.mockResolvedValueOnce(user).mockResolvedValueOnce(now);

      await expect(deliver()).resolves.toBe('NOT_ELIGIBLE');

      expect(email.digestEmails).toEqual([]);
    },
  );

  it('ADR-006: a commit that keeps failing leaves the claim, and the send is logged', async () => {
    const { deliver, connection, deliveries, log } = build();
    connection.transaction.mockRejectedValue(new Error('down'));

    await expect(deliver()).resolves.toBe('UNSAVED');

    expect(connection.transaction).toHaveBeenCalledTimes(1 + DIGEST_COMMIT_RETRIES);
    expect(deliveries.retryByJob).not.toHaveBeenCalled();
    expect(log.recordAccountEmailByJob).toHaveBeenCalledTimes(1);
  });

  it('a claim taken over meanwhile: its new owner writes the memories', async () => {
    const { deliver, deliveries, memories } = build();
    deliveries.completeByJob.mockResolvedValue(false);

    await deliver();

    expect(memories.saveByJob).not.toHaveBeenCalled();
  });

  it.each([
    [new TemporaryMailError('MAIL_UNAVAILABLE'), 'RETRY', 1, true],
    [new TemporaryMailError('MAIL_DAILY_QUOTA'), 'QUOTA', 1, false],
    [new TemporaryMailError('MAIL_WAIT_EXCEEDED'), 'RETRY', 0, false],
  ])('BR-008-32: after %s', async (error, result, logged, counted) => {
    const { deliver, email, deliveries, log } = build();
    email.digestFailures.push(error);

    await expect(deliver()).resolves.toBe(result);

    expect(log.recordAccountEmailByJob).toHaveBeenCalledTimes(logged);
    expect(deliveries.retryByJob).toHaveBeenCalledWith(
      ID,
      expect.any(String),
      expect.any(Date),
      counted,
    );
  });

  it('BR-008-32: a permanent refusal gives the day up, keeping the window and the memories', async () => {
    const { deliver, email, deliveries, memories } = build({ row: { failedDays: 2 } });
    email.digestFailures.push(new PermanentMailError('MAIL_RECIPIENT_REFUSED'));

    await expect(deliver()).resolves.toBe('FAILED');

    expect(deliveries.failByJob.mock.calls[0]?.[2]).toEqual({
      failedDays: 3,
      day: '2099-01-16',
    });
    expect(memories.saveByJob).not.toHaveBeenCalled();
  });

  it('the 6th failed day in a row keeps the window and the memories', async () => {
    const { deliver, email, deliveries, memories } = build({ row: { failedDays: 5 } });
    email.digestFailures.push(new PermanentMailError('MAIL_RECIPIENT_REFUSED'));

    await deliver();

    expect(deliveries.failByJob.mock.calls[0]?.[2]).toEqual({ failedDays: 6, day: '2099-01-16' });
    expect(memories.saveByJob).not.toHaveBeenCalled();
  });

  it.each([
    [6, 7],
    [9, 10],
  ])(
    'after %i failed days, the next one moves to the present with the memories, and counts on',
    async (before, after) => {
      const { deliver, email, deliveries, memories } = build({ row: { failedDays: before } });
      email.digestFailures.push(new PermanentMailError('MAIL_RECIPIENT_REFUSED'));

      await deliver();

      expect(deliveries.failByJob.mock.calls[0]?.[2]).toEqual({
        failedDays: after,
        skipTo: UP_TO,
        memoryBehind: false,
        day: '2099-01-16',
      });
      expect(memories.saveByJob).toHaveBeenCalledTimes(1);
    },
  );

  it('moved to the present with nothing composed: the memories are behind', async () => {
    const { deliver, composer, deliveries } = build({ row: { failedDays: 6, attempts: 5 } });

    await deliver();

    expect(composer.compose).not.toHaveBeenCalled();
    expect(deliveries.failByJob.mock.calls[0]?.[2]).toMatchObject({ memoryBehind: true });
  });

  it('a composition that fails is retried, and no attempt to write is logged', async () => {
    const { deliver, composer, log, deliveries } = build();
    composer.compose.mockRejectedValue(new Error('down'));

    await expect(deliver()).resolves.toBe('RETRY');

    expect(log.recordAccountEmailByJob).not.toHaveBeenCalled();
    expect(deliveries.retryByJob).toHaveBeenCalled();
  });

  describe('BR-008-24: a failure while the account is paused keeps nothing for later', () => {
    it.each([
      ['a composition that fails', { attempts: 1 }],
      ['a claim taken more often than the attempts of a day', { attempts: 5 }],
    ])('%s: settled, the memories behind, no failed day', async (_what, row) => {
      const { deliver, composer, deliveries } = build({ row: { ...row, failedDays: 2 } });
      composer.compose.mockRejectedValue(new Error('down'));
      composer.canReceive.mockResolvedValue(false);

      await expect(deliver()).resolves.toBe('NOT_ELIGIBLE');

      expect(deliveries.completeByJob.mock.calls[0]?.[2]).toEqual({
        outcome: 'NOT_ELIGIBLE',
        cutoffAt: UP_TO,
        day: '2099-01-16',
        memoryBehind: true,
      });
      expect(deliveries.retryByJob).not.toHaveBeenCalled();
      expect(deliveries.failByJob).not.toHaveBeenCalled();
    });

    it('paused between the composition and a send that fails: settled with the memories', async () => {
      const { deliver, composer, email, deliveries, memories } = build();
      composer.canReceive.mockResolvedValue(false);
      email.digestFailures.push(new TemporaryMailError('MAIL_UNAVAILABLE'));

      await expect(deliver()).resolves.toBe('NOT_ELIGIBLE');

      expect(deliveries.completeByJob.mock.calls[0]?.[2]).toEqual({
        outcome: 'NOT_ELIGIBLE',
        cutoffAt: UP_TO,
        day: '2099-01-16',
      });
      expect(memories.saveByJob).toHaveBeenCalledTimes(1);
    });

    it('when that cannot be asked, it is a failure like any other', async () => {
      const { deliver, composer, deliveries } = build();
      composer.compose.mockRejectedValue(new Error('down'));
      composer.canReceive.mockRejectedValue(new Error('down'));

      await expect(deliver()).resolves.toBe('RETRY');

      expect(deliveries.completeByJob).not.toHaveBeenCalled();
    });

    it('a first run is not settled this way: it is retried', async () => {
      const { deliver, composer, deliveries } = build();
      composer.compose.mockRejectedValue(new Error('down'));
      composer.canReceive.mockResolvedValue(false);

      await expect(deliver('PRIME')).resolves.toBe('RETRY');

      expect(deliveries.completeByJob).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['given up', new PermanentMailError('MAIL_RECIPIENT_REFUSED'), 'FAILED', 'failByJob'],
    ['to be retried', new TemporaryMailError('MAIL_UNAVAILABLE'), 'RETRY', 'retryByJob'],
  ] as const)(
    'BR-008-24: a send that failed, %s, writes only what is to be remembered unsent',
    async (_what, error, result, settledBy) => {
      const held = { ...memory, memory: { knownCodes: ['HELD'], unfollowedCodes: [] } };
      const { deliver, email, deliveries, memories } = build({
        composition: { ...toSend, memoriesIfNotSent: [held] },
      });
      email.digestFailures.push(error);

      await expect(deliver()).resolves.toBe(result);

      expect(deliveries[settledBy]).toHaveBeenCalledTimes(1);
      expect(memories.saveByJob.mock.calls).toEqual([[{}, ID, 'f1', NOW, held.memory]]);
    },
  );

  it('gives up a claim taken more often than the attempts of a day, composing nothing', async () => {
    const { deliver, composer, deliveries } = build({ row: { attempts: 5 } });

    await expect(deliver('PRIME')).resolves.toBe('FAILED');

    expect(composer.compose).not.toHaveBeenCalled();
    // A first run counts no failed day against an account.
    expect(deliveries.failByJob.mock.calls[0]?.[2]).toEqual({ failedDays: 0, day: null });
  });
});
