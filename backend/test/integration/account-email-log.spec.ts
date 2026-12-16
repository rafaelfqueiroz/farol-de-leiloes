// SPEC-008 BR-008-33 / #8 part C: the confirmation and password-recovery send attempts, as they are
// STORED in `notificationlogs` after real requests (real AuthModule and MongoDB; the clock and the
// mailer are fakes). The collection, the schema and its indexes are the existing ones.
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { NotificationLog } from '../../src/reminders/schemas/notification-log.schema.js';
import { UserEntity, type UserDocument } from '../../src/users/schemas/user.schema.js';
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
    harness = await createAuthTestApp(db);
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
    for (const mail of [
      ...harness.mailbox.verificationEmails,
      ...harness.mailbox.passwordResetEmails,
    ]) {
      expect(stored).not.toContain(mail.token);
    }
  });

  it('SC-05: an address with no account answers like a known one, sends nothing and stores no row', async () => {
    const account = await signUp();
    const before = await logs.countDocuments();
    const mails = harness.mailbox.passwordResetEmails.length;

    const unknown = await recover('nobody@example.test').expect(200);
    await flush();

    expect(await logs.countDocuments()).toBe(before);
    expect(harness.mailbox.passwordResetEmails).toHaveLength(mails);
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
    expect(harness.mailbox.passwordResetEmails.filter((mail) => mail.email === email)).toHaveLength(
      1,
    );
    expect(logged).toContain('not logged');
    expect(logged).not.toContain(email);
  });
});
