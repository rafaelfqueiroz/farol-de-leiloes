// SPEC-008 BR-008-33 / #8 part C: every confirmation and password-recovery send attempt, resends
// included, is recorded (event, account, recipient, channel, outcome; the time is the row's own).
// Recording never changes what is sent, what the caller is answered or how long it waits (SC-05),
// and never holds a link, a token or a message body (SC-15).
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';
import type { EmailService } from '../email/email.service.js';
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
  const users = new FakeUsersService();
  const email = new FakeEmailSender();
  const logs = new FakeNotificationLogsRepository();
  const tokenRepo = new FakeAccountTokenRepository();
  const privacy = wirePrivacy(clock, users as unknown as UsersService);
  const service = new AuthService(
    users as unknown as UsersService,
    { sign: () => 'signed-token' } as unknown as ServiceDeps[1],
    email as unknown as EmailService,
    new AccountTokenService(tokenRepo as unknown as AccountTokenRepository, clock),
    new SessionsService(new FakeSessionsRepository() as unknown as SessionsRepository, clock),
    new LoginAttemptsService(
      new FakeLoginAttemptsRepository() as unknown as LoginAttemptsRepository,
      clock,
    ),
    privacy.consents,
    privacy.whatsapp,
    clock,
    new NotificationLogService(logs as unknown as NotificationLogsRepository),
  );
  return { service, users, email, logs, clock, tokenRepo };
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
    const { service, users, email, logs } = build();
    users.seed(localAccount());

    await service.resendVerification(ID);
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
    expect(stored).not.toContain(email.passwordResetEmails[0]?.token);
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

        if (eventType === 'EMAIL_CONFIRMATION') await service.resendVerification(ID);
        else await service.requestPasswordReset(ADDRESS);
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

    await expect(service.resendVerification(ID)).resolves.toBeUndefined();
    await expect(service.requestPasswordReset(ADDRESS)).resolves.toBeUndefined();
    await service.flushDeliveries();

    expect(email.verificationEmails).toHaveLength(1);
    expect(email.passwordResetEmails).toHaveLength(1);
    expect(logs.calls).toBe(2);
    const text = logged.loggedText();
    expect(text).toContain('not logged');
    for (const secret of [
      ADDRESS,
      email.verificationEmails[0]?.token ?? '',
      email.passwordResetEmails[0]?.token ?? '',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('SC-05: no answer waits for the log write', async () => {
    const { service, users, email, logs } = build();
    users.seed(localAccount({ email: 'other@example.test', _id: '64b000000000000000000099' }));
    logs.hang = true;

    await expect(service.register(registration)).resolves.toHaveProperty('accessToken');
    await expect(service.resendVerification('64b000000000000000000099')).resolves.toBeUndefined();
    await expect(service.requestPasswordReset('other@example.test')).resolves.toBeUndefined();

    await vi.waitFor(() => expect(logs.calls).toBe(3));
    expect(email.verificationEmails).toHaveLength(2);
    expect(email.passwordResetEmails).toHaveLength(1);
  });

  it('flushDeliveries also waits for a log write that starts while it is draining', async () => {
    const { service, users, email, logs } = build();
    users.seed(localAccount());
    // Both the send and the write are held, so the drain certainly begins before the write does.
    let releaseSend!: () => void;
    const sending = new Promise<void>((resolve) => (releaseSend = resolve));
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

    expect(email.passwordResetEmails).toEqual([]);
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
