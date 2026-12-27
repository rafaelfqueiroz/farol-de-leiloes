// SPEC-010 BR-010-01: a sign-up creates the account `pending`, writes the consent records, then
// activates it with one conditional update. Until then every authentication path refuses it, so a
// concurrent sign-in can never obtain a session for an account the rollback might delete. The
// interleavings are held deterministically: the sign-up is paused INSIDE its consent write (a gate
// in the fake repository) while the other request runs (TS-03, TS-06). The conditional queries
// themselves are held against MongoDB in test/integration/privacy.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service.js';
import { AccountTakeoverCleanup } from '../users/account-takeover-cleanup.js';
import { DomainError } from '../common/errors/domain-error.js';
import type { EmailService } from '../email/email.service.js';
import type { UsersService } from '../users/users.service.js';
import { PENDING_SIGNUP_TTL_MS } from '../users/user-account.js';
import type { GoogleIdentity } from './google/google-identity.js';
import { AccountTokenService } from './tokens/account-token.service.js';
import type { AccountTokenRepository } from './tokens/account-token.repository.js';
import { SessionsService } from './sessions/sessions.service.js';
import type { SessionsRepository } from './sessions/sessions.repository.js';
import { LoginAttemptsService } from './login-attempts/login-attempts.service.js';
import type { LoginAttemptsRepository } from './login-attempts/login-attempts.repository.js';
import { FakeClock, MINUTE } from '../../test/fakes/fake-clock.js';
import { FakeEmailSender } from '../../test/fakes/fake-email-sender.js';
import {
  FakeAccountTokenRepository,
  FakeLoginAttemptsRepository,
  FakeSessionsRepository,
} from '../../test/fakes/fake-auth-repositories.js';
import { FakeUsersService } from '../../test/fakes/fake-users-service.js';
import { spyOnLogger } from '../../test/support/logger-spy.js';
import { wirePrivacy } from '../../test/support/privacy-services.js';
import { NotificationLogService } from '../reminders/notification-log.service.js';
import type { NotificationLogsRepository } from '../reminders/notification-logs.repository.js';
import { FakeNotificationLogsRepository } from '../../test/fakes/fake-notification-logs.js';

function build() {
  const users = new FakeUsersService();
  const clock = new FakeClock();
  users.now = () => clock.now();
  const email = new FakeEmailSender();
  const tokenRepo = new FakeAccountTokenRepository();
  const sessionRepo = new FakeSessionsRepository();
  const sign = vi.fn((payload: { sub: string }) => `jwt:${payload.sub}`);
  const privacy = wirePrivacy(clock, users as unknown as UsersService);
  const service = new AuthService(
    users as unknown as UsersService,
    { sign } as unknown as JwtService,
    email as unknown as EmailService,
    new AccountTokenService(tokenRepo as unknown as AccountTokenRepository, clock),
    new SessionsService(sessionRepo as unknown as SessionsRepository, clock),
    new LoginAttemptsService(
      new FakeLoginAttemptsRepository() as unknown as LoginAttemptsRepository,
      clock,
    ),
    privacy.consents,
    privacy.whatsapp,
    clock,
    new NotificationLogService(
      new FakeNotificationLogsRepository() as unknown as NotificationLogsRepository,
    ),
    new AccountTakeoverCleanup(users as unknown as UsersService),
    privacy.unfinishedSignups,
  );
  return { service, users, clock, email, tokenRepo, sessionRepo, privacy };
}

/** Holds the sign-up inside its first consent write until the test lets it go (or fail). */
function pauseConsentWrite(privacy: ReturnType<typeof build>['privacy']) {
  let reachedResolve!: () => void;
  const reached = new Promise<void>((resolve) => (reachedResolve = resolve));
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  privacy.consentsRepo.beforeInsert = async () => {
    reachedResolve();
    await released;
  };
  return { reached, release };
}

const registration = {
  email: 'new@example.test',
  password: 'a-password',
  name: 'New User',
  acceptTerms: true,
} as const;

const google = (overrides: Partial<GoogleIdentity> = {}): GoogleIdentity => ({
  googleId: 'g-1',
  email: 'ana@example.test',
  emailVerified: true,
  name: 'Ana Teste',
  ...overrides,
});

async function error(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
}

describe('BR-010-01: a Google sign-up in flight is invisible to every other sign-in', () => {
  it('a concurrent Google sign-in and code exchange are refused, no session exists, and the failed consent write leaves nothing', async () => {
    const ctx = build();
    const logged = spyOnLogger();
    const first = await ctx.service.beginGoogleSignIn(google());
    const second = await ctx.service.beginGoogleSignIn(google()); // another tab, same person
    const gate = pauseConsentWrite(ctx.privacy);

    const original = ctx.service.completeGoogleSignup(first);
    const settled = error(original);
    await gate.reached;
    // The account exists, `pending`, while its consent records are being written...
    expect([...ctx.users.accounts.values()].map((a) => a.status)).toEqual(['pending']);

    // ...and a second sign-in finds it by the Google id and by the email, and is refused.
    expect(await error(ctx.service.beginGoogleSignIn(google()))).toEqual(
      new DomainError('GOOGLE_SIGN_IN_FAILED'),
    );
    expect(await error(ctx.service.beginGoogleSignIn(google({ googleId: 'g-other' })))).toEqual(
      new DomainError('GOOGLE_SIGN_IN_FAILED'),
    );
    // The other tab's code, finished now, is refused too (and no session, no favourites).
    expect(await error(ctx.service.completeGoogleSignup(second))).toEqual(
      new DomainError('GOOGLE_SIGN_IN_FAILED'),
    );
    expect(ctx.sessionRepo.stored).toEqual([]);
    expect(ctx.tokenRepo.stored.filter((t) => t.purpose === 'google_exchange')).toEqual([]);

    // The original consent write now fails: the rollback deletes the pending account...
    ctx.privacy.consentsRepo.failInsertsWith = new Error('db down');
    gate.release();
    expect(await settled).toEqual(new Error('db down'));

    // ...and nothing was orphaned: no account, no session, no consent row.
    expect(ctx.users.accounts.size).toBe(0);
    expect(ctx.sessionRepo.stored).toEqual([]);
    expect(ctx.privacy.consentsRepo.rows).toEqual([]);
    expect(logged.loggedText()).toContain('account rolled back');
  });

  it('when the consent write succeeds the account is activated and the original request gets its session', async () => {
    const ctx = build();
    const code = await ctx.service.beginGoogleSignIn(google());
    const gate = pauseConsentWrite(ctx.privacy);

    const original = ctx.service.completeGoogleSignup(code);
    await gate.reached;
    gate.release();

    await expect(original).resolves.toMatchObject({ accessToken: expect.any(String) });
    expect([...ctx.users.accounts.values()].map((a) => a.status)).toEqual(['active']);
    expect(ctx.sessionRepo.stored).toHaveLength(1);
    // Now the account is a normal one: a later Google sign-in gets an exchange code.
    await expect(ctx.service.beginGoogleSignIn(google())).resolves.toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('BR-010-01: an e-mail sign-up in flight cannot be signed in to, reset or confirmed', () => {
  it('login with the right password, a reset request and a Google sign-in are refused; the failed consent write leaves nothing', async () => {
    const ctx = build();
    const gate = pauseConsentWrite(ctx.privacy);

    const original = ctx.service.register(registration);
    const settled = error(original);
    await gate.reached;
    expect([...ctx.users.accounts.values()].map((a) => a.status)).toEqual(['pending']);

    expect(
      await error(
        ctx.service.login(
          { email: registration.email, password: registration.password },
          '203.0.113.7',
        ),
      ),
    ).toEqual(new DomainError('INVALID_CREDENTIALS'));
    expect(
      await error(
        ctx.service.beginGoogleSignIn(google({ email: registration.email, googleId: 'g-9' })),
      ),
    ).toEqual(new DomainError('GOOGLE_SIGN_IN_FAILED'));
    await ctx.service.requestPasswordReset(registration.email);
    await ctx.service.flushDeliveries();
    expect(ctx.email.recoveryEmails).toEqual([]);
    expect(ctx.sessionRepo.stored).toEqual([]);

    ctx.privacy.consentsRepo.failInsertsWith = new Error('db down');
    gate.release();
    expect(await settled).toEqual(new Error('db down'));

    expect(ctx.users.accounts.size).toBe(0);
    expect(ctx.sessionRepo.stored).toEqual([]);
    expect(ctx.email.verificationEmails).toEqual([]);
    expect(
      await error(
        ctx.service.login(
          { email: registration.email, password: registration.password },
          '203.0.113.7',
        ),
      ),
    ).toEqual(new DomainError('INVALID_CREDENTIALS'));
  });

  it('after a successful sign-up the same login works', async () => {
    const ctx = build();
    await ctx.service.register(registration);

    await expect(
      ctx.service.login(
        { email: registration.email, password: registration.password },
        '203.0.113.7',
      ),
    ).resolves.toMatchObject({ user: { email: registration.email } });
  });
});

describe('BR-010-01: an abandoned pending account does not hold the address', () => {
  /** A sign-up that crashed after creating the account: pending, with no consent rows. */
  async function abandoned(ctx: ReturnType<typeof build>, email: string, googleId?: string) {
    const created = googleId
      ? await ctx.users.createGoogleAccount({ googleId, email, name: 'Crashed' })
      : await ctx.users.createLocalAccount({ email, name: 'Crashed', password: 'old-password' });
    return typeof created._id === 'string' ? created._id : created._id.toHexString();
  }

  it('a sign-up that collides with a pending account older than 15 minutes replaces it', async () => {
    const ctx = build();
    const oldId = await abandoned(ctx, registration.email);
    ctx.clock.advance(PENDING_SIGNUP_TTL_MS + MINUTE);

    await ctx.service.register(registration);

    expect(ctx.users.accounts.has(oldId)).toBe(false);
    const accounts = [...ctx.users.accounts.values()];
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.status).toBe('active');
  });

  it('a pending account younger than that answers as a taken e-mail and is left alone', async () => {
    const ctx = build();
    const youngId = await abandoned(ctx, registration.email);
    ctx.clock.advance(PENDING_SIGNUP_TTL_MS - MINUTE);

    expect(await error(ctx.service.register(registration))).toEqual(
      new DomainError('EMAIL_ALREADY_REGISTERED'),
    );

    expect(ctx.users.accounts.get(youngId)?.status).toBe('pending');
    expect(ctx.privacy.consentsRepo.rows).toEqual([]);
  });

  it('an ACTIVE account is never replaced, however old', async () => {
    const ctx = build();
    const id = await abandoned(ctx, registration.email);
    await ctx.users.activateAccount(id);
    ctx.clock.advance(PENDING_SIGNUP_TTL_MS * 10);

    expect(await error(ctx.service.register(registration))).toEqual(
      new DomainError('EMAIL_ALREADY_REGISTERED'),
    );

    expect(ctx.users.accounts.get(id)?.status).toBe('active');
  });

  it('a Google sign-in and completion replace a stale pending account of the same identity', async () => {
    const ctx = build();
    const oldId = await abandoned(ctx, 'ana@example.test', 'g-1');
    ctx.clock.advance(PENDING_SIGNUP_TTL_MS + MINUTE);

    const code = await ctx.service.beginGoogleSignIn(google());
    expect(ctx.users.accounts.has(oldId)).toBe(false);
    await ctx.service.completeGoogleSignup(code);

    const accounts = [...ctx.users.accounts.values()];
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ googleId: 'g-1', status: 'active' });
  });

  it('a fresh pending account of the same Google identity refuses the sign-in and survives', async () => {
    const ctx = build();
    const youngId = await abandoned(ctx, 'ana@example.test', 'g-1');
    ctx.clock.advance(PENDING_SIGNUP_TTL_MS - MINUTE);

    expect(await error(ctx.service.beginGoogleSignIn(google()))).toEqual(
      new DomainError('GOOGLE_SIGN_IN_FAILED'),
    );

    expect(ctx.users.accounts.get(youngId)?.status).toBe('pending');
    expect(ctx.sessionRepo.stored).toEqual([]);
  });
});

describe('BR-010-01: when the activation itself fails', () => {
  it('and the rollback also fails, the account stays pending and cannot sign in', async () => {
    const ctx = build();
    const logged = spyOnLogger();
    ctx.users.activateAccount = async () => {
      throw new Error('activation failed');
    };
    ctx.users.discardUnfinishedSignup = async () => {
      throw new Error('delete failed');
    };

    await expect(ctx.service.register(registration)).rejects.toThrow('activation failed');

    const [stuck] = [...ctx.users.accounts.values()];
    expect(stuck?.status).toBe('pending');
    // The consent rows exist but the account is unusable: no session, no login, no reset.
    expect(ctx.sessionRepo.stored).toEqual([]);
    expect(ctx.email.verificationEmails).toEqual([]);
    expect(
      await error(
        ctx.service.login(
          { email: registration.email, password: registration.password },
          '203.0.113.7',
        ),
      ),
    ).toEqual(new DomainError('INVALID_CREDENTIALS'));
    expect(logged.loggedText()).toContain(
      'Sign-up activation could not be completed (Error); account NOT rolled back',
    );
  });

  it('with the rollback working, the account is deleted and the address is free', async () => {
    const ctx = build();
    ctx.users.activateAccount = async () => false; // the update matched nothing

    await expect(ctx.service.register(registration)).rejects.toThrow();

    expect(ctx.users.accounts.size).toBe(0);
    expect(ctx.sessionRepo.stored).toEqual([]);
  });
});

// #182: the rows of a sign-up that never completed go with its account.
describe('BR-010-01: an account that is removed before it completed takes its consent rows', () => {
  const rowsOf = (ctx: ReturnType<typeof build>) => [
    ...ctx.privacy.consentsRepo.rows,
    ...ctx.privacy.whatsappRepo.rows,
  ];
  const failActivation = (ctx: ReturnType<typeof build>) => {
    ctx.users.activateAccount = async () => {
      throw new Error('activation failed');
    };
  };
  /** A sign-up that crashed after writing its rows: still pending, older than the window. */
  async function abandonedWithRows(ctx: ReturnType<typeof build>, googleId?: string) {
    const email = googleId ? 'ana@example.test' : registration.email;
    const created = googleId
      ? await ctx.users.createGoogleAccount({ googleId, email, name: 'Crashed' })
      : await ctx.users.createLocalAccount({ email, name: 'Crashed', password: 'old-password' });
    const id = typeof created._id === 'string' ? created._id : created._id.toHexString();
    await ctx.privacy.consents.recordAcceptance(
      id,
      { terms: '0.1', privacy: '0.1' },
      'signup_email',
    );
    await ctx.privacy.whatsapp.recordAtSignup(id, false);
    ctx.clock.advance(PENDING_SIGNUP_TTL_MS + MINUTE);
    return id;
  }

  it('the rollback of a sign-up whose activation failed leaves no row', async () => {
    const ctx = build();
    spyOnLogger();
    failActivation(ctx);

    expect(await error(ctx.service.register(registration))).toEqual(new Error('activation failed'));

    expect(ctx.users.accounts.size).toBe(0);
    expect(rowsOf(ctx)).toEqual([]);
  });

  it('a WhatsApp write that fails leaves no acceptance behind', async () => {
    const ctx = build();
    spyOnLogger();
    ctx.privacy.whatsappRepo.failInsertsWith = new Error('db down');

    expect(await error(ctx.service.register(registration))).toEqual(new Error('db down'));

    expect(rowsOf(ctx)).toEqual([]);
  });

  it('a Google sign-up that could not be finished leaves no row', async () => {
    const ctx = build();
    spyOnLogger();
    const code = await ctx.service.beginGoogleSignIn(google());
    failActivation(ctx);

    expect(await error(ctx.service.completeGoogleSignup(code))).toEqual(
      new Error('activation failed'),
    );

    expect(rowsOf(ctx)).toEqual([]);
  });

  it('an account a later sign-up already removed leaves no row either', async () => {
    const ctx = build();
    spyOnLogger();
    ctx.users.activateAccount = async (id: string) => {
      ctx.users.accounts.delete(id);
      return false;
    };

    await error(ctx.service.register(registration));

    expect(rowsOf(ctx)).toEqual([]);
  });

  it('when the rollback fails the account stays pending and keeps its rows', async () => {
    const ctx = build();
    spyOnLogger();
    failActivation(ctx);
    ctx.users.discardUnfinishedSignup = async () => {
      throw new Error('delete failed');
    };

    await error(ctx.service.register(registration));

    expect(ctx.users.accounts.size).toBe(1);
    expect(ctx.privacy.consentsRepo.rows).toHaveLength(2);
    expect(ctx.privacy.whatsappRepo.rows).toHaveLength(1);
  });

  it('a row deletion that fails is logged by kind and the original error still surfaces', async () => {
    const ctx = build();
    const logged = spyOnLogger();
    failActivation(ctx);
    ctx.privacy.consentsRepo.failDeletesWith = new TypeError('secret detail');

    expect(await error(ctx.service.register(registration))).toEqual(new Error('activation failed'));

    expect(logged.loggedText()).toContain('consent records of a removed sign-up');
    expect(logged.loggedText()).toContain('TypeError');
    expect(logged.loggedText()).not.toContain('secret detail');
  });

  it('a sign-up that replaces an abandoned one removes its rows and records its own', async () => {
    const ctx = build();
    const oldId = await abandonedWithRows(ctx);

    const result = await ctx.service.register(registration);

    expect(rowsOf(ctx).filter((row) => row.userId === oldId)).toEqual([]);
    expect(rowsOf(ctx).filter((row) => row.userId === result.user._id)).toHaveLength(3);
  });

  it('a Google sign-in that replaces an abandoned one removes its rows', async () => {
    const ctx = build();
    await abandonedWithRows(ctx, 'g-1');

    await ctx.service.beginGoogleSignIn(google());

    expect(ctx.users.accounts.size).toBe(0);
    expect(rowsOf(ctx)).toEqual([]);
  });

  it('a discard that fails on the Google id still removes the rows of the account the email removed', async () => {
    const ctx = build();
    const oldId = await abandonedWithRows(ctx);
    const discard = ctx.users.discardAbandonedPending.bind(ctx.users);
    ctx.users.discardAbandonedPending = async (keys, now) => {
      const ids = keys.email === undefined ? [] : await discard({ email: keys.email }, now);
      if (keys.googleId !== undefined) throw new Error('db down');
      return ids;
    };

    expect(
      await error(ctx.service.beginGoogleSignIn(google({ email: registration.email }))),
    ).toEqual(new Error('db down'));

    expect(ctx.users.accounts.has(oldId)).toBe(false);
    expect(rowsOf(ctx).filter((row) => row.userId === oldId)).toEqual([]);
  });

  it('a row deletion that fails does not fail the sign-up that replaces the account', async () => {
    const ctx = build();
    const logged = spyOnLogger();
    await abandonedWithRows(ctx);
    ctx.privacy.consentsRepo.failDeletesWith = new Error('db down');

    await expect(ctx.service.register(registration)).resolves.toMatchObject({
      accessToken: expect.any(String),
    });

    expect(logged.loggedText()).toContain('consent records of a removed sign-up');
  });
});
