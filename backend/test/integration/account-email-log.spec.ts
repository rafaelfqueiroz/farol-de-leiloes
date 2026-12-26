// SPEC-008 BR-008-33 / #8 part C: the confirmation and password-recovery send attempts, as they are
// STORED in `notificationlogs` after real requests (real AuthModule and MongoDB; the clock and the
// mailer are fakes). The collection, the schema and its indexes are the existing ones.
import { getModelToken } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { NotificationPreferencesService } from '../../src/notifications/notification-preferences.service.js';
import { NotificationsModule } from '../../src/notifications/notifications.module.js';
import { NotificationLog } from '../../src/reminders/schemas/notification-log.schema.js';
import { AccountTokenService } from '../../src/auth/tokens/account-token.service.js';
import { UserEntity, type UserDocument } from '../../src/users/schemas/user.schema.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import { MINUTE } from '../fakes/fake-clock.js';
import { createAuthTestApp, type AuthTestApp } from '../support/auth-test-app.js';
import { captureAllLogOutput } from '../support/logger-spy.js';
import { useTestDatabase } from '../support/test-database.js';

const PASSWORD = 'correct horse battery';

describe('BR-008-33: account e-mails in the notification log', () => {
  const db = useTestDatabase();
  let harness: AuthTestApp;
  let logs: Model<NotificationLog>;
  let users: Model<UserDocument>;
  let counter = 0;

  const server = () => harness.app.getHttpServer() as Parameters<typeof request>[0];
  const flush = () => harness.moduleRef.get(AuthService).flushDeliveries();
  const nextEmail = () => `log-${(counter += 1)}@example.test`;

  async function signUp(email = nextEmail()) {
    const registered = await request(server())
      .post('/api/auth/register')
      .send({ email, password: PASSWORD, name: 'Conta Teste', acceptTerms: true })
      .expect(201);
    await flush();
    return {
      email,
      id: registered.body.user._id as string,
      token: registered.body.accessToken as string,
    };
  }
  const resend = (token: string) =>
    request(server())
      .post('/api/auth/resend-verification')
      .set('Authorization', `Bearer ${token}`)
      .send();
  const recover = (email: string) =>
    request(server()).post('/api/auth/reset-password-request').send({ email });

  const rowsOf = async (userId: string) =>
    (await logs.collection.find({}).sort({ createdAt: 1, _id: 1 }).toArray()).filter(
      (row) => String(row['userId']) === userId,
    );

  beforeAll(async () => {
    harness = await createAuthTestApp(db, [NotificationsModule]);
    logs = harness.moduleRef.get(getModelToken(NotificationLog.name));
    users = harness.moduleRef.get(getModelToken(UserEntity.name));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await harness.app.close();
  });

  it('stores one row per attempt: sign-up, resend and recovery, with nothing but the facts', async () => {
    const account = await signUp();
    await resend(account.token).expect(200);
    await recover(account.email).expect(200);
    await flush();

    const rows = await rowsOf(account.id);

    expect(rows.map((row) => row['eventType'])).toEqual([
      'EMAIL_CONFIRMATION',
      'EMAIL_CONFIRMATION',
      'PASSWORD_RECOVERY',
    ]);
    for (const row of rows) {
      // No reminder, no error, and no field that could hold a link, a token or a body.
      expect(Object.keys(row).sort()).toEqual(
        [
          '__v',
          '_id',
          'channel',
          'createdAt',
          'eventType',
          'recipient',
          'success',
          'userId',
        ].sort(),
      );
      expect(row).toMatchObject({ channel: 'EMAIL', recipient: account.email, success: true });
      expect(row['createdAt']).toBeInstanceOf(Date);
    }
    const stored = JSON.stringify(rows);
    for (const mail of [...harness.mailbox.verificationEmails, ...harness.mailbox.recoveryEmails]) {
      expect(stored).not.toContain(mail.token);
    }
  });

  it('AC-21, BR-008-07: with every preference off, both still go out, and neither can be turned off', async () => {
    const account = await signUp();
    const ctx = await anAccessContext(account.id);
    const preferences = harness.moduleRef.get(NotificationPreferencesService, { strict: false });
    const { mailbox } = harness;
    const sentTo = (emails: { email: string }[]) =>
      emails.filter((mail) => mail.email === account.email).length;
    const optional = (await preferences.list(ctx)).filter((preference) => !preference.locked);
    expect(optional.length).toBeGreaterThan(0);

    const off = await preferences.update(
      ctx,
      optional.map(({ eventType }) => ({ eventType, channel: 'EMAIL', enabled: false })),
      0, // the credential version of a new account
    );
    const stillOn = off.preferences.filter((row) => row.channels.some(({ enabled }) => enabled));
    expect(stillOn).toEqual(off.preferences.filter((row) => row.locked));
    expect(stillOn.map((row) => row.eventType)).toEqual(
      expect.arrayContaining(['EMAIL_CONFIRMATION', 'PASSWORD_RECOVERY']),
    );
    const before = sentTo(mailbox.verificationEmails);
    await resend(account.token).expect(200);
    await recover(account.email).expect(200);
    await flush();

    expect(sentTo(mailbox.verificationEmails)).toBe(before + 1);
    expect(sentTo(mailbox.recoveryEmails)).toBe(1);
  });

  it('keeps the message id the sender answered with, on every account e-mail it has one for', async () => {
    harness.mailbox.senderMessageId = 'mensagem-ficticia-7';
    try {
      const account = await signUp();
      await recover(account.email).expect(200);
      await flush();

      expect((await rowsOf(account.id)).map((row) => row['senderMessageId'])).toEqual([
        'mensagem-ficticia-7',
        'mensagem-ficticia-7',
      ]);
    } finally {
      harness.mailbox.senderMessageId = undefined;
    }
  });

  it('SC-05: an address with no account answers like a known one, sends nothing and stores no row', async () => {
    const account = await signUp();
    const before = await logs.countDocuments();
    const mails = harness.mailbox.recoveryEmails.length;

    const unknown = await recover('nobody@example.test').expect(200);
    await flush();

    expect(await logs.countDocuments()).toBe(before);
    expect(harness.mailbox.recoveryEmails).toHaveLength(mails);
    const known = await recover(account.email).expect(200);
    await flush();
    expect(unknown.body).toEqual(known.body);
  });

  it('BR-001-16: a deactivated account is sent nothing and gets no row', async () => {
    const account = await signUp();
    await users.updateOne({ email: account.email }, { $set: { status: 'deactivated' } });
    const before = await logs.countDocuments();

    await recover(account.email).expect(200);
    await flush();

    expect(await logs.countDocuments()).toBe(before);
  });

  it('a failed send is stored as failed, by its error class only', async () => {
    const account = await signUp();
    class SmtpDown extends Error {
      override readonly name = 'SmtpDown';
    }
    vi.spyOn(harness.mailbox, 'sendPasswordResetEmail').mockRejectedValueOnce(
      new SmtpDown(`refused ${account.email}`),
    );

    await recover(account.email).expect(200);
    await flush();

    const [, failed] = await rowsOf(account.id);
    expect(failed).toMatchObject({
      eventType: 'PASSWORD_RECOVERY',
      success: false,
      errorMessage: 'SmtpDown',
    });
  });

  it('a log write that fails changes neither the e-mail nor the answer, and logs no address', async () => {
    vi.spyOn(logs, 'create').mockRejectedValue(new Error('the database is down') as never);
    const email = nextEmail();
    const output = captureAllLogOutput();

    let logged = '';
    try {
      const account = await signUp(email);
      await resend(account.token).expect(200);
      await recover(email).expect(200);
      await flush();
      logged = output.text();
      expect(await rowsOf(account.id)).toEqual([]);
    } finally {
      output.restore();
    }

    expect(harness.mailbox.verificationEmails.filter((mail) => mail.email === email)).toHaveLength(
      2,
    );
    expect(harness.mailbox.recoveryEmails.filter((mail) => mail.email === email)).toHaveLength(1);
    expect(logged).toContain('not logged');
    expect(logged).not.toContain(email);
  });

  // BR-001-21, BR-001-22: the log sits inside the per-account recovery limit.
  describe('with the recovery e-mail limit', () => {
    const askAgain = (email: string) => recover(email).expect(200);
    const ask = async (email: string) => {
      await askAgain(email);
      await flush();
    };
    const recoveryRowsOf = async (userId: string) =>
      (await rowsOf(userId)).filter((row) => row['eventType'] === 'PASSWORD_RECOVERY');
    const mailsTo = (email: string) =>
      harness.mailbox.recoveryEmails.filter((mail) => mail.email === email);
    const unusedLinks = (userId: string) =>
      users.db.collection('accountTokens').countDocuments({
        userId: new Types.ObjectId(userId),
        purpose: 'account_recovery',
        usedAt: null,
      });
    /** Whether a mailed link is still accepted; asking spends that link and no other. */
    const works = async (token = '') =>
      (await harness.moduleRef.get(AccountTokenService).consume(token, 'account_recovery')) !==
      null;
    const waitsOf = async (email: string) => {
      const user = await users.collection.findOne({ email });
      const entries = user?.['recoveryEmailSentAt'] as { waitReleased: boolean }[] | undefined;
      return entries?.map((entry) => entry.waitReleased);
    };
    const failNextSend = () =>
      vi
        .spyOn(harness.mailbox, 'sendPasswordResetEmail')
        .mockRejectedValueOnce(new Error('smtp down'));

    it('stores one row per send attempt and none for a request over the limit', async () => {
      const account = await signUp();

      await ask(account.email);
      await ask(account.email); // within the wait
      harness.clock.advance(2 * MINUTE);
      const failing = failNextSend();
      await ask(account.email);
      await ask(account.email); // the failed send released its wait
      await ask(account.email); // within the wait again

      const rows = await recoveryRowsOf(account.id);
      expect(rows.map((row) => row['success'])).toEqual([true, false, true]);
      expect(mailsTo(account.email)).toHaveLength(2);
      expect(await waitsOf(account.email)).toEqual([false, true, false]);
      expect(await unusedLinks(account.id)).toBe(1);
      const [older, newest] = mailsTo(account.email);
      expect(await works(older?.token)).toBe(false);
      expect(await works(failing.mock.calls[0]?.[1])).toBe(false);
      expect(await works(newest?.token)).toBe(true);
    });

    describe.each(['fails', 'hangs'] as const)('when the log write %s', (trouble) => {
      let release: () => void = () => undefined;
      // Also after a failed assertion: the app's shutdown waits for the writes still held.
      afterEach(() => release());

      /** Every write from here on is refused, or is not answered until `release`. */
      function breakLog() {
        const held = new Promise<void>((resolve) => (release = resolve));
        const write = vi.spyOn(logs, 'create');
        if (trouble === 'fails') {
          write.mockRejectedValue(new Error('the database is down') as never);
        } else {
          write.mockReturnValue(held as never);
        }
        return { write, release };
      }

      it('a sent link still replaces the older ones and the wait holds', async () => {
        const account = await signUp();
        await ask(account.email);
        harness.clock.advance(2 * MINUTE);
        const log = breakLog();

        await askAgain(account.email);

        await vi.waitFor(async () => {
          expect(mailsTo(account.email)).toHaveLength(2);
          expect(await unusedLinks(account.id)).toBe(1);
        });
        expect(await waitsOf(account.email)).toEqual([false, false]);
        expect(log.write).toHaveBeenCalledTimes(1);
        const [older, newest] = mailsTo(account.email);
        expect(await works(older?.token)).toBe(false);
        expect(await works(newest?.token)).toBe(true);
        log.release();
        await ask(account.email);
        expect(mailsTo(account.email)).toHaveLength(2);
      });

      /** A second request whose send is refused while the log is in trouble. */
      async function failSecondSend() {
        const account = await signUp();
        await ask(account.email);
        harness.clock.advance(2 * MINUTE);
        const log = breakLog();
        const failing = failNextSend();
        await askAgain(account.email);
        await vi.waitFor(async () => expect(await waitsOf(account.email)).toEqual([false, true]));
        expect(log.write).toHaveBeenCalledTimes(1);
        const earlier = mailsTo(account.email)[0]?.token;
        return { account, log, earlier, unsent: failing.mock.calls[0]?.[1] };
      }

      it('a failed send releases its wait and both links still work', async () => {
        const { account, earlier, unsent } = await failSecondSend();

        expect(await unusedLinks(account.id)).toBe(2);
        expect(await works(earlier)).toBe(true);
        expect(await works(unsent)).toBe(true);
      });

      it('after a failed send the next one goes at once and only its link works', async () => {
        const { account, log, earlier, unsent } = await failSecondSend();
        log.release();

        await ask(account.email); // at once

        expect(mailsTo(account.email)).toHaveLength(2);
        expect(await unusedLinks(account.id)).toBe(1);
        expect(await works(earlier)).toBe(false);
        expect(await works(unsent)).toBe(false);
        expect(await works(mailsTo(account.email)[1]?.token)).toBe(true);
      });
    });
  });
});
