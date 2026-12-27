// SPEC-008 BR-008-33 / #8 part C: every confirmation and password-recovery send attempt, resends
// included, is recorded (event, account, recipient, channel, outcome; the time is the row's own).
// Recording never changes what is sent, what the caller is answered or how long it waits (SC-05),
// and never holds a link, a token or a message body (SC-15).
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';
import { AccountTakeoverCleanup } from '../users/account-takeover-cleanup.js';
import type { EmailService } from '../email/email.service.js';
import type { MailReceipt } from '../email/mailer.js';
import type { UsersService } from '../users/users.service.js';
import { NotificationLogService } from '../reminders/notification-log.service.js';
import type { NotificationLogsRepository } from '../reminders/notification-logs.repository.js';
import { FakeEmailSender } from '../../test/fakes/fake-email-sender.js';
import { FakeNotificationLogsRepository } from '../../test/fakes/fake-notification-logs.js';
import { FakeUsersService, type FakeAccount } from '../../test/fakes/fake-users-service.js';
import { FakeClock, MINUTE } from '../../test/fakes/fake-clock.js';
import {
  FakeAccountTokenRepository,
  FakeLoginAttemptsRepository,
  FakeSessionsRepository,
} from '../../test/fakes/fake-auth-repositories.js';
import { wirePrivacy } from '../../test/support/privacy-services.js';
import { spyOnLogger } from '../../test/support/logger-spy.js';
import type { AccountTokenRepository } from './tokens/account-token.repository.js';
import type { SessionsRepository } from './sessions/sessions.repository.js';
import type { LoginAttemptsRepository } from './login-attempts/login-attempts.repository.js';
import { AccountTokenService } from './tokens/account-token.service.js';
import { SessionsService } from './sessions/sessions.service.js';
import { LoginAttemptsService } from './login-attempts/login-attempts.service.js';

type ServiceDeps = ConstructorParameters<typeof AuthService>;

const ID = '64b000000000000000000001';
const ADDRESS = 'local@example.test';
const registration = {
  email: 'new@example.test',
  password: 'a-password',
  name: 'New User',
  acceptTerms: true,
} as const;

function build() {
  const clock = new FakeClock();
  const users = new FakeUsersService(clock);
  const email = new FakeEmailSender();
  const logs = new FakeNotificationLogsRepository();
  const tokenRepo = new FakeAccountTokenRepository();
  const privacy = wirePrivacy(clock, users as unknown as UsersService);
  const accountTokens = new AccountTokenService(
    tokenRepo as unknown as AccountTokenRepository,
    clock,
  );
  const service = new AuthService(
    users as unknown as UsersService,
    { sign: () => 'signed-token' } as unknown as ServiceDeps[1],
    email as unknown as EmailService,
    accountTokens,
    new SessionsService(new FakeSessionsRepository() as unknown as SessionsRepository, clock),
    new LoginAttemptsService(
      new FakeLoginAttemptsRepository() as unknown as LoginAttemptsRepository,
      clock,
    ),
    privacy.consents,
    privacy.whatsapp,
    clock,
    new NotificationLogService(logs as unknown as NotificationLogsRepository),
    new AccountTakeoverCleanup(users as unknown as UsersService),
    privacy.unfinishedSignups,
  );
  return { service, users, email, logs, clock, tokenRepo, accountTokens };
}

function localAccount(overrides: Partial<FakeAccount> = {}): FakeAccount {
  return {
    _id: ID,
    email: ADDRESS,
    name: 'Local User',
    password: 'correct-password',
    providers: ['local'],
    emailVerified: false,
    createdAt: new Date('2026-01-01T12:00:00.000Z'),
    updatedAt: new Date('2026-01-01T12:00:00.000Z'),
    ...overrides,
  };
}

/** What one successful attempt stores, and nothing else: no link, no token, no body. */
const sent = (eventType: string, recipient: string) => ({
  accountId: ID,
  eventType,
  channel: 'EMAIL',
  recipient,
  success: true,
});

const smtpError = (code: string) =>
  Object.assign(new Error(`550 refused ${ADDRESS} https://app/verify-email/secret`), { code });

describe('account e-mails are recorded in the notification log (BR-008-33)', () => {
  it('records the confirmation e-mail of a sign-up', async () => {
    const { service, logs } = build();

    await service.register(registration);
    await service.flushDeliveries();

    expect(logs.stored).toEqual([sent('EMAIL_CONFIRMATION', registration.email)]);
  });

  it('records every resend of the confirmation e-mail', async () => {
    const { service, users, email, logs, clock } = build();
    users.seed(localAccount());

    await service.resendVerification(ID);
    clock.advance(2 * MINUTE); // the wait between two resends of one account (SC-04)
    await service.resendVerification(ID);
    await service.flushDeliveries();

    expect(email.verificationEmails).toHaveLength(2);
    expect(logs.stored).toEqual([
      sent('EMAIL_CONFIRMATION', ADDRESS),
      sent('EMAIL_CONFIRMATION', ADDRESS),
    ]);
  });

  it('records every password-recovery e-mail, for an unconfirmed address too', async () => {
    const { service, users, logs, clock } = build();
    users.seed(localAccount());

    await service.requestPasswordReset(ADDRESS);
    await service.flushDeliveries();
    clock.advance(2 * MINUTE); // the wait between two recovery e-mails of one account (BR-001-21)
    await service.requestPasswordReset(ADDRESS);
    await service.flushDeliveries();

    expect(logs.stored).toEqual([
      sent('PASSWORD_RECOVERY', ADDRESS),
      sent('PASSWORD_RECOVERY', ADDRESS),
    ]);
  });

  it('SC-15: a stored row holds no link and no token', async () => {
    const { service, users, email, logs } = build();
    users.seed(localAccount());

    await service.resendVerification(ID);
    await service.requestPasswordReset(ADDRESS);
    await service.flushDeliveries();

    const stored = JSON.stringify(logs.stored);
    expect(logs.stored).toHaveLength(2);
    expect(stored).not.toContain(email.verificationEmails[0]?.token);
    expect(stored).not.toContain(email.recoveryEmails[0]?.token);
    expect(stored).not.toContain('http');
  });

  it('records a failed confirmation send by its code only, and the sign-up still succeeds', async () => {
    const { service, email, logs } = build();
    email.sendVerificationEmail = async () => {
      throw smtpError('EENVELOPE');
    };

    await expect(service.register(registration)).resolves.toHaveProperty('accessToken');
    await service.flushDeliveries();

    expect(logs.stored).toEqual([
      {
        ...sent('EMAIL_CONFIRMATION', registration.email),
        success: false,
        errorMessage: 'EENVELOPE',
      },
    ]);
  });

  it('records a failed recovery send by its code only, and answers the same', async () => {
    const { service, users, email, logs } = build();
    users.seed(localAccount());
    email.sendPasswordResetEmail = async () => {
      throw smtpError('ETIMEDOUT');
    };

    await expect(service.requestPasswordReset(ADDRESS)).resolves.toBeUndefined();
    await service.flushDeliveries();

    expect(logs.stored).toEqual([
      { ...sent('PASSWORD_RECOVERY', ADDRESS), success: false, errorMessage: 'ETIMEDOUT' },
    ]);
  });

  // SC-15: the stored value is persisted and exported, and a provider's `code` is its own text.
  describe.each(['EMAIL_CONFIRMATION', 'PASSWORD_RECOVERY'] as const)(
    'what a failed %s send stores as errorMessage',
    (eventType) => {
      async function storedFor(failure: Error): Promise<string | undefined> {
        const { service, users, email, logs } = build();
        users.seed(localAccount());
        const reject = async () => {
          throw failure;
        };
        email.sendVerificationEmail = reject;
        email.sendPasswordResetEmail = reject;

        // a resend that could not send says so (SC-04); a recovery request answers as always (SC-05)
        if (eventType === 'EMAIL_CONFIRMATION') {
          await expect(service.resendVerification(ID)).rejects.toMatchObject({
            code: 'INTERNAL_ERROR',
          });
        } else await service.requestPasswordReset(ADDRESS);
        await service.flushDeliveries();

        expect(logs.stored).toHaveLength(1);
        expect(logs.stored[0]).toMatchObject({ eventType, success: false });
        return logs.stored[0]?.errorMessage;
      }
      const withCode = (code: unknown) => Object.assign(new Error('x'), { code });

      it.each(['EAUTH', 'EENVELOPE', 'ETIMEDOUT', 'ERR_TLS_CERT_ALTNAME_INVALID'])(
        'keeps the code %s',
        async (code) => {
          expect(await storedFor(withCode(code))).toBe(code);
        },
      );

      it.each([
        ['free text with an address', 'rejected <user@example.test>'],
        ['an address alone', 'USER@EXAMPLE.TEST'],
        ['a lower-case sentence', 'mailbox unavailable'],
        ['an over-long code', 'E'.repeat(65)],
        ['digits only', '5511987654321'],
        ['a number', 550],
      ])('keeps the error class instead of %s', async (_label, code) => {
        const stored = await storedFor(withCode(code));

        expect(stored).toBe('Error');
        expect(stored).not.toContain('@');
      });

      it('stores UNKNOWN_ERROR when neither the code nor the class name is safe', async () => {
        const failure = withCode('rejected <user@example.test>');
        failure.name = 'refused <user@example.test>';

        expect(await storedFor(failure)).toBe('UNKNOWN_ERROR');
      });
    },
  );

  it('a log that cannot be written stops no e-mail, reaches no caller and logs no personal data', async () => {
    const { service, users, email, logs } = build();
    users.seed(localAccount());
    logs.failWith = new Error(`E11000 duplicate key { recipient: "${ADDRESS}" }`);
    const logged = spyOnLogger();

    await expect(service.resendVerification(ID)).resolves.toEqual({ retryAfterSeconds: 120 });
    await expect(service.requestPasswordReset(ADDRESS)).resolves.toBeUndefined();
    await service.flushDeliveries();

    expect(email.verificationEmails).toHaveLength(1);
    expect(email.recoveryEmails).toHaveLength(1);
    expect(logs.calls).toBe(2);
    const text = logged.loggedText();
    expect(text).toContain('not logged');
    for (const secret of [
      ADDRESS,
      email.verificationEmails[0]?.token ?? '',
      email.recoveryEmails[0]?.token ?? '',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('SC-05: no answer waits for the log write', async () => {
    const { service, users, email, logs } = build();
    users.seed(localAccount({ email: 'other@example.test', _id: '64b000000000000000000099' }));
    logs.hang = true;

    await expect(service.register(registration)).resolves.toHaveProperty('accessToken');
    await expect(service.resendVerification('64b000000000000000000099')).resolves.toEqual({
      retryAfterSeconds: 120,
    });
    await expect(service.requestPasswordReset('other@example.test')).resolves.toBeUndefined();

    await vi.waitFor(() => expect(logs.calls).toBe(3));
    expect(email.verificationEmails).toHaveLength(2);
    expect(email.recoveryEmails).toHaveLength(1);
  });

  it('flushDeliveries also waits for a log write that starts while it is draining', async () => {
    const { service, users, email, logs } = build();
    users.seed(localAccount());
    // Both the send and the write are held, so the drain certainly begins before the write does.
    let releaseSend!: () => void;
    const sending = new Promise<MailReceipt>((resolve) => (releaseSend = () => resolve({})));
    email.sendPasswordResetEmail = () => sending;
    let releaseWrite!: () => void;
    const writing = new Promise<void>((resolve) => (releaseWrite = resolve));
    let writeStarted!: () => void;
    const started = new Promise<void>((resolve) => (writeStarted = resolve));
    vi.spyOn(logs, 'recordAccountEmailByJob').mockImplementation(() => {
      writeStarted();
      return writing;
    });

    await service.requestPasswordReset(ADDRESS);
    let settled = false;
    const drained = service.flushDeliveries().then(() => {
      settled = true;
    });
    releaseSend();
    await started;
    await new Promise((resolve) => setImmediate(resolve)); // every queued microtask has now run

    expect(settled).toBe(false);
    releaseWrite();
    await drained;
    expect(settled).toBe(true);
  });

  it.each([
    ['no account', undefined],
    ['a deactivated account', localAccount({ status: 'deactivated' })],
    ['a closed account', localAccount({ status: 'closed' })],
    ['a pending sign-up', localAccount({ status: 'pending' })],
  ])('records nothing for a recovery request with %s: nothing is sent', async (_label, seeded) => {
    const { service, users, email, logs } = build();
    if (seeded) users.seed(seeded);

    await expect(service.requestPasswordReset(ADDRESS)).resolves.toBeUndefined();
    await service.flushDeliveries();

    expect(email.recoveryEmails).toEqual([]);
    expect(logs.calls).toBe(0);
  });

  it('records nothing for a refused resend: nothing is sent', async () => {
    const { service, users, logs } = build();
    users.seed(localAccount({ emailVerified: true }));

    await expect(service.resendVerification(ID)).rejects.toThrow();
    await service.flushDeliveries();

    expect(logs.calls).toBe(0);
  });
});

// BR-001-21, BR-001-22 with SPEC-008 BR-008-33: the delivery log sits inside the recovery limit.
// It records send attempts only, and its writes change nothing about the limit or the links.
describe('the recovery e-mail limit and the delivery log', () => {
  function start() {
    const ctx = build();
    ctx.users.seed(localAccount());
    return ctx;
  }
  type Ctx = ReturnType<typeof start>;

  async function ask(ctx: Ctx) {
    await ctx.service.requestPasswordReset(ADDRESS);
    await ctx.service.flushDeliveries();
  }
  const row = sent('PASSWORD_RECOVERY', ADDRESS);
  const failedRow = { ...row, success: false, errorMessage: 'ETIMEDOUT' };
  const links = (ctx: Ctx) =>
    ctx.tokenRepo.stored.filter((token) => token.purpose === 'account_recovery' && !token.usedAt);
  /** Whether a mailed link is still accepted; asking spends that link and no other. */
  const works = async (ctx: Ctx, token = '') =>
    (await ctx.accountTokens.consume(token, 'account_recovery')) !== null;
  const reset = (ctx: Ctx, token = '') => ctx.service.resetPassword(token, 'new-password');
  async function expectRefused(ctx: Ctx, token?: string) {
    await expect(reset(ctx, token)).rejects.toMatchObject({ code: 'INVALID_RESET_TOKEN' });
  }
  const waits = (ctx: Ctx) =>
    ctx.users.accounts.get(ID)?.recoveryEmailSentAt?.map((entry) => entry.waitReleased);
  /** The next send, and only it, is refused; answers the token it was handed. */
  function failNextSend(ctx: Ctx) {
    const failing = vi
      .spyOn(ctx.email, 'sendPasswordResetEmail')
      .mockRejectedValueOnce(smtpError('ETIMEDOUT'));
    return () => failing.mock.calls[0]?.[1];
  }

  it('BR-001-21: a request within the 2-minute wait sends nothing and writes no row', async () => {
    const ctx = start();
    await ask(ctx);
    ctx.clock.advance(2 * MINUTE - 1);

    await ask(ctx);

    expect(ctx.email.recoveryEmails).toHaveLength(1);
    expect(ctx.logs.stored).toEqual([row]);
    expect(ctx.logs.calls).toBe(1);
  });

  it('BR-001-21: the 6th request of an hour sends nothing and writes no row', async () => {
    const ctx = start();
    for (let request = 0; request < 6; request += 1) {
      await ask(ctx);
      ctx.clock.advance(10 * MINUTE);
    }

    expect(ctx.email.recoveryEmails).toHaveLength(5);
    expect(ctx.logs.stored).toEqual(Array.from({ length: 5 }, () => row));
    expect(ctx.logs.calls).toBe(5);
  });

  it('BR-008-33: each send attempt is one row, the one after a released wait included', async () => {
    const ctx = start();
    await ask(ctx);
    ctx.clock.advance(2 * MINUTE);
    failNextSend(ctx);
    await ask(ctx);

    await ask(ctx); // the same instant: the failed send released its wait
    await ask(ctx); // within the wait of the one just sent: no attempt

    expect(ctx.logs.stored).toEqual([row, failedRow, row]);
    expect(ctx.logs.calls).toBe(3);
  });

  it('BR-008-33: a link that cannot be written is no send attempt and writes no row', async () => {
    const ctx = start();
    const insert = vi.spyOn(ctx.tokenRepo, 'insert').mockRejectedValueOnce(new Error('db'));
    spyOnLogger();

    await ask(ctx);

    expect(insert).toHaveBeenCalledTimes(1); // the request was claimed and reached the link
    expect(ctx.email.recoveryEmails).toEqual([]);
    expect(waits(ctx)).toEqual([true]);
    expect(ctx.logs.calls).toBe(0);
  });

  it('BR-001-22: a late failure is logged and releases its own wait only', async () => {
    const ctx = start();
    spyOnLogger();
    let fail: (error: Error) => void = () => undefined;
    vi.spyOn(ctx.email, 'sendPasswordResetEmail').mockImplementationOnce(
      () => new Promise((_resolve, reject) => (fail = reject)),
    );
    await ctx.service.requestPasswordReset(ADDRESS); // stalls in the send
    await vi.waitFor(() => expect(links(ctx)).toHaveLength(1));
    ctx.clock.advance(2 * MINUTE);
    await ctx.service.requestPasswordReset(ADDRESS);
    await vi.waitFor(() => expect(ctx.logs.calls).toBe(1));

    fail(smtpError('ETIMEDOUT'));
    await ctx.service.flushDeliveries();
    await ask(ctx); // still within the later request's wait

    expect(waits(ctx)).toEqual([true, false]);
    expect(ctx.email.recoveryEmails).toHaveLength(1);
    expect(ctx.logs.stored).toEqual([row, failedRow]);
  });

  // A write in trouble: refused, or never answered until the test ends. Everything below is looked
  // at before `release`, so a hanging write is still hanging then.
  describe.each(['fails', 'hangs'] as const)('when the log write %s', (trouble) => {
    function breakLog(ctx: Ctx) {
      spyOnLogger();
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      if (trouble === 'fails') ctx.logs.failWith = new Error('the database is down');
      const write = vi.spyOn(ctx.logs, 'recordAccountEmailByJob');
      if (trouble === 'hangs') write.mockImplementation(() => held);
      return { write, release };
    }

    it('BR-001-22: a sent link still replaces the older ones and the wait holds', async () => {
      const ctx = start();
      await ask(ctx);
      ctx.clock.advance(2 * MINUTE);
      const log = breakLog(ctx);

      await expect(ctx.service.requestPasswordReset(ADDRESS)).resolves.toBeUndefined();

      await vi.waitFor(() => {
        expect(ctx.email.recoveryEmails).toHaveLength(2);
        expect(links(ctx)).toHaveLength(1);
      });
      expect(waits(ctx)).toEqual([false, false]);
      expect(log.write).toHaveBeenCalledTimes(1);
      const [older, newest] = ctx.email.recoveryEmails;
      await expectRefused(ctx, older?.token);
      await expect(reset(ctx, newest?.token)).resolves.toBeUndefined();
      log.release();
      await ask(ctx);
      expect(ctx.email.recoveryEmails).toHaveLength(2);
    });

    /** A second request whose send is refused while the log is in trouble. */
    async function failSecondSend(ctx: Ctx) {
      await ask(ctx);
      ctx.clock.advance(2 * MINUTE);
      const log = breakLog(ctx);
      const unsent = failNextSend(ctx);
      await expect(ctx.service.requestPasswordReset(ADDRESS)).resolves.toBeUndefined();
      await vi.waitFor(() => expect(waits(ctx)).toEqual([false, true]));
      expect(log.write).toHaveBeenCalledTimes(1);
      return { log, earlier: ctx.email.recoveryEmails[0]?.token, unsent: unsent() };
    }

    it('BR-001-22: a failed send releases its wait and both links still work', async () => {
      const ctx = start();

      const { log, earlier, unsent } = await failSecondSend(ctx);

      expect(links(ctx)).toHaveLength(2);
      expect(await works(ctx, earlier)).toBe(true);
      expect(await works(ctx, unsent)).toBe(true);
      log.release();
    });

    it('BR-001-22: after a failed send the next one goes at once and only its link works', async () => {
      const ctx = start();
      const { log, earlier, unsent } = await failSecondSend(ctx);
      log.release();

      await ask(ctx); // the same instant

      expect(ctx.email.recoveryEmails).toHaveLength(2);
      expect(links(ctx)).toHaveLength(1);
      await expectRefused(ctx, earlier);
      await expectRefused(ctx, unsent);
      await expect(reset(ctx, ctx.email.recoveryEmails[1]?.token)).resolves.toBeUndefined();
    });
  });
});

// SC-04 with SPEC-008 BR-008-33: the delivery log sits inside the resend limit too.
describe('the confirmation resend limit and the delivery log', () => {
  const row = sent('EMAIL_CONFIRMATION', ADDRESS);

  it('one row per attempt with its outcome, and none for a refused request', async () => {
    const { service, users, email, logs, clock } = build();
    users.seed(localAccount());
    spyOnLogger();

    await service.resendVerification(ID);
    await expect(service.resendVerification(ID)).rejects.toMatchObject({
      code: 'CONFIRMATION_RESEND_LIMITED',
    });
    clock.advance(2 * MINUTE);
    vi.spyOn(email, 'sendVerificationEmail').mockRejectedValueOnce(smtpError('ETIMEDOUT'));
    await expect(service.resendVerification(ID)).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    await service.flushDeliveries();

    expect(logs.stored).toEqual([row, { ...row, success: false, errorMessage: 'ETIMEDOUT' }]);
    expect(logs.calls).toBe(2);
  });

  it('a log write that fails changes neither the answer nor the limit', async () => {
    const { service, users, email, logs } = build();
    users.seed(localAccount());
    logs.failWith = new Error('the database is down');
    spyOnLogger();

    await expect(service.resendVerification(ID)).resolves.toEqual({ retryAfterSeconds: 120 });
    await expect(service.resendVerification(ID)).rejects.toMatchObject({
      code: 'CONFIRMATION_RESEND_LIMITED',
    });
    await service.flushDeliveries();

    expect(email.verificationEmails).toHaveLength(1);
  });
});
