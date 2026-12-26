// SC-04, BR-001-06: confirmation e-mail resends are limited per account (one every 2 minutes, 5 per
// hour), through the real API on a real MongoDB (TS-02): the atomic claim, what survives a restart,
// the answers, and who can see the stored instants. Time is the harness's FakeClock (TS-06), the
// mailer a fake (TS-07). The claim's rule itself is shared with recovery (account-email-limit.spec).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { AuthService } from '../../src/auth/auth.service.js';
import { UserEntity, UserSchema, type UserDocument } from '../../src/users/schemas/user.schema.js';
import { UsersService } from '../../src/users/users.service.js';
import { HOUR, MINUTE } from '../fakes/fake-clock.js';
import { type AuthTestApp, createAuthTestApp } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';

const PASSWORD = 'correct horse battery';
const FIELD = 'confirmationEmailSentAt';
const SENT = { message: 'Verification email sent', retryAfterSeconds: 120 };
const limited = (retryAfterSeconds: number) => ({
  code: 'CONFIRMATION_RESEND_LIMITED',
  context: { retryAfterSeconds },
});

interface Stored {
  updatedAt: Date;
  confirmationEmailSentAt?: { at: Date; waitReleased: boolean }[];
  recoveryEmailSentAt?: { at: Date; waitReleased: boolean }[];
}

describe('confirmation e-mail resends per account (SC-04)', () => {
  const db = useTestDatabase();
  let ctx: AuthTestApp;
  let users: UsersService;
  let auth: AuthService;
  let model: Model<UserDocument>;
  let counter = 0;

  const server = () => ctx.app.getHttpServer() as Parameters<typeof request>[0];
  const stored = async (id: string): Promise<Stored> =>
    (await model.collection.findOne({ _id: new Types.ObjectId(id) })) as unknown as Stored;
  const linksOf = (id: string) =>
    model.db
      .collection('accountTokens')
      .find({ userId: new Types.ObjectId(id), purpose: 'email_confirmation', usedAt: null })
      .toArray();
  const sentTo = (email: string) =>
    ctx.mailbox.verificationEmails.filter((mail) => mail.email === email);
  const rowsOf = async (id: string) => {
    await auth.flushDeliveries();
    return model.db
      .collection('notificationlogs')
      .find({ userId: new Types.ObjectId(id) })
      .toArray();
  };
  const confirm = (token: string) =>
    request(server()).post('/api/auth/verify-email').send({ token });

  /** Signs up through the API: one confirmation e-mail, which is not a resend. */
  async function signUp() {
    counter += 1;
    const email = `confirmation-${counter}@example.test`;
    const registered = await request(server())
      .post('/api/auth/register')
      .send({ email, password: PASSWORD, name: 'Ana Teste', acceptTerms: true })
      .expect(201);
    const body = registered.body as { accessToken: string; user: { _id: string } };
    return { id: body.user._id, email, token: body.accessToken };
  }
  async function resend(who: { token: string }) {
    const response = await request(server())
      .post('/api/auth/resend-verification')
      .set('Authorization', `Bearer ${who.token}`);
    return { status: response.status, body: response.body as unknown };
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp(db);
    users = ctx.moduleRef.get(UsersService);
    auth = ctx.moduleRef.get(AuthService);
    model = ctx.moduleRef.get(getModelToken(UserEntity.name));
    await model.db.syncIndexes();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('the claim', () => {
    it('of many claims at the same moment exactly one wins, and stores its entry', async () => {
      const { id } = await signUp();
      const now = ctx.clock.now();

      const results = await Promise.all(
        Array.from({ length: 25 }, () => users.claimAccountEmail(id, FIELD, now)),
      );

      expect(results.filter(Boolean)).toEqual([[{ at: now, waitReleased: false }]]);
      expect((await stored(id)).confirmationEmailSentAt).toEqual([
        { at: now, waitReleased: false },
      ]);
    });

    it('holds for 2 minutes to the millisecond and counts an entry for 1 hour', async () => {
      const { id } = await signUp();
      const start = ctx.clock.now().getTime();
      const claims = async (ms: number) =>
        (await users.claimAccountEmail(id, FIELD, new Date(start + ms))) !== null;

      await expect(claims(0)).resolves.toBe(true);
      await expect(claims(2 * MINUTE - 1)).resolves.toBe(false);
      await expect(claims(2 * MINUTE)).resolves.toBe(true);
      for (const minute of [10, 20, 30]) await expect(claims(minute * MINUTE)).resolves.toBe(true);
      await expect(claims(HOUR - 1)).resolves.toBe(false);
      await expect(claims(HOUR)).resolves.toBe(true);
    });

    it('a release touches only its own field', async () => {
      const { id } = await signUp();
      const now = ctx.clock.now();
      await users.claimAccountEmail(id, FIELD, now);
      await users.claimAccountEmail(id, 'recoveryEmailSentAt', now);

      await users.releaseAccountEmailWait(id, FIELD, now);

      const after = await stored(id);
      expect(after.confirmationEmailSentAt).toEqual([{ at: now, waitReleased: true }]);
      expect(after.recoveryEmailSentAt).toEqual([{ at: now, waitReleased: false }]);
    });

    it('does not touch updatedAt, and writes nothing for an account that is not active', async () => {
      const { id } = await signUp();
      const before = (await stored(id)).updatedAt;
      await users.claimAccountEmail(id, FIELD, ctx.clock.now());
      await users.releaseAccountEmailWait(id, FIELD, ctx.clock.now());
      expect((await stored(id)).updatedAt).toEqual(before);

      const closed = await signUp();
      await model.collection.updateOne(
        { _id: new Types.ObjectId(closed.id) },
        { $set: { status: 'closed' } },
      );

      await expect(users.claimAccountEmail(closed.id, FIELD, ctx.clock.now())).resolves.toBeNull();
      expect(await stored(closed.id)).not.toHaveProperty(FIELD);
    });
  });

  describe('the request', () => {
    it('sign-up stores no claim, so a resend right after it is accepted', async () => {
      const who = await signUp();
      expect(await stored(who.id)).not.toHaveProperty(FIELD);

      expect(await resend(who)).toEqual({ status: 200, body: SENT });

      expect(sentTo(who.email)).toHaveLength(2);
      expect((await stored(who.id)).confirmationEmailSentAt).toHaveLength(1);
    });

    it('over the limit: 429 with the seconds left, and no e-mail, link, row or stored change', async () => {
      const who = await signUp();
      await resend(who);
      const links = await linksOf(who.id);
      const entries = (await stored(who.id)).confirmationEmailSentAt;
      const rows = (await rowsOf(who.id)).length;
      ctx.clock.advance(1_001);

      expect(await resend(who)).toEqual({ status: 429, body: limited(119) });

      expect(sentTo(who.email)).toHaveLength(2);
      expect(await linksOf(who.id)).toEqual(links);
      expect((await stored(who.id)).confirmationEmailSentAt).toEqual(entries);
      expect(await rowsOf(who.id)).toHaveLength(rows);
    });

    it('the 5th of an hour answers the hourly wait and the 6th is refused', async () => {
      const who = await signUp();
      for (let request_ = 0; request_ < 4; request_ += 1) {
        await resend(who);
        ctx.clock.advance(10 * MINUTE);
      }
      // 40 minutes after the first, which leaves the hour in 20
      expect(await resend(who)).toEqual({
        status: 200,
        body: { ...SENT, retryAfterSeconds: 1200 },
      });
      ctx.clock.advance(10 * MINUTE);

      expect(await resend(who)).toEqual({ status: 429, body: limited(600) });

      ctx.clock.advance(10 * MINUTE);
      expect((await resend(who)).status).toBe(200);
    });

    it('of many requests at the same moment exactly one sends an e-mail', async () => {
      const who = await signUp();

      const answers = await Promise.all(Array.from({ length: 10 }, () => resend(who)));

      expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1);
      expect(answers.filter((answer) => answer.status === 429)).toHaveLength(9);
      expect(sentTo(who.email)).toHaveLength(2);
      expect(await linksOf(who.id)).toHaveLength(1);
      expect(await rowsOf(who.id)).toHaveLength(2);
    });

    it('a new service instance on the same database still sees the limit', async () => {
      const who = await signUp();
      await resend(who);
      // A second instance with its own connection: nothing of the first one's memory.
      const restarted = await Test.createTestingModule({
        imports: [
          MongooseModule.forRoot(db.uri),
          MongooseModule.forFeature([{ name: UserEntity.name, schema: UserSchema }]),
        ],
        providers: [UsersService],
      }).compile();
      try {
        const fresh = restarted.get(UsersService);
        await expect(fresh.claimAccountEmail(who.id, FIELD, ctx.clock.now())).resolves.toBeNull();
      } finally {
        await restarted.close();
      }
    });

    it('recovery and confirmation never use up each other’s allowance', async () => {
      const who = await signUp();
      const recover = async () => {
        await request(server())
          .post('/api/auth/reset-password-request')
          .send({ email: who.email })
          .expect(200);
        await auth.flushDeliveries();
      };
      const recoveries = () =>
        ctx.mailbox.recoveryEmails.filter((mail) => mail.email === who.email);

      await resend(who);
      await recover();
      expect(recoveries()).toHaveLength(1);
      ctx.clock.advance(2 * MINUTE);
      await recover();

      expect(await resend(who)).toEqual({ status: 200, body: SENT });
      expect(recoveries()).toHaveLength(2);
      expect((await stored(who.id)).confirmationEmailSentAt).toHaveLength(2);
      expect((await stored(who.id)).recoveryEmailSentAt).toHaveLength(2);
    });

    it('keeps the earlier link until the new one has been sent', async () => {
      const who = await signUp();
      const earlier = sentTo(who.email)[0]?.token ?? '';

      await resend(who);

      expect(await linksOf(who.id)).toHaveLength(1);
      await confirm(earlier).expect(400);
      await confirm(sentTo(who.email)[1]?.token ?? '').expect(200);
    });

    it('a failed send answers an error, keeps both links and releases only its wait', async () => {
      const who = await signUp();
      const earlier = sentTo(who.email)[0]?.token ?? '';
      const failing = vi
        .spyOn(ctx.mailbox, 'sendVerificationEmail')
        .mockRejectedValueOnce(new Error('smtp down'));

      expect(await resend(who)).toEqual({
        status: 500,
        body: { code: 'INTERNAL_ERROR', context: {} },
      });
      const unsent = failing.mock.calls[0]?.[1] ?? '';
      failing.mockRestore();

      expect((await stored(who.id)).confirmationEmailSentAt?.map((e) => e.waitReleased)).toEqual([
        true,
      ]);
      expect(await linksOf(who.id)).toHaveLength(2);
      expect((await rowsOf(who.id)).map((row) => row['success'] as boolean).sort()).toEqual([
        false,
        true,
      ]);
      expect(await resend(who)).toEqual({ status: 200, body: SENT }); // at once
      await confirm(earlier).expect(400);
      await confirm(unsent).expect(400);
    });

    it('sign-up still succeeds when its e-mail cannot be sent', async () => {
      vi.spyOn(ctx.mailbox, 'sendVerificationEmail').mockRejectedValueOnce(new Error('smtp down'));

      const who = await signUp();

      expect(await stored(who.id)).not.toHaveProperty(FIELD);
    });

    it('the checks before the claim answer as before, and claim nothing', async () => {
      const who = await signUp();
      await confirm(sentTo(who.email)[0]?.token ?? '').expect(200);

      expect(await resend(who)).toEqual({
        status: 409,
        body: { code: 'EMAIL_ALREADY_VERIFIED', context: {} },
      });
      expect(await stored(who.id)).not.toHaveProperty(FIELD);
    });
  });

  describe('who sees the stored instants', () => {
    async function claimed() {
      const who = await signUp();
      await users.claimAccountEmail(who.id, FIELD, ctx.clock.now());
      return who;
    }

    it('no read of the account document carries them', async () => {
      const { id, email } = await claimed();

      const reads = [
        await users.findById(id),
        await users.findByIdFull(id),
        await users.findByEmail(email),
        await users.validatePassword(email, PASSWORD),
        await users.updateProfile(id, { name: 'Ana Nova' }, 0),
        await users.update(id, { name: 'Ana Outra' }),
        ...(await users.findAll()),
        await users.findAccountRecord(id),
      ];

      expect(reads.every(Boolean)).toBe(true);
      expect(JSON.stringify(reads)).not.toContain(FIELD);
    });

    it('no other HTTP answer carries them, the sign-in and /auth/me included', async () => {
      const { email } = await claimed();

      const login = await request(server())
        .post('/api/auth/login')
        .set('X-Forwarded-For', '203.0.113.7')
        .send({ email, password: PASSWORD })
        .expect(200);
      const me = await request(server())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${(login.body as { accessToken: string }).accessToken}`)
        .expect(200);

      expect(JSON.stringify([login.body, me.body])).not.toContain(FIELD);
    });

    it('the privacy export reads every entry as it is held (BR-010-08)', async () => {
      const { id } = await claimed();

      await expect(users.accountEmailRequests(id, FIELD)).resolves.toEqual([
        { at: ctx.clock.now(), waitReleased: false },
      ]);
      await expect(users.accountEmailRequests(id, 'recoveryEmailSentAt')).resolves.toEqual([]);
    });

    it('the purge removes them with the rest (BR-010-15)', async () => {
      const { id } = await claimed();
      await users.closeAccount(id, ctx.clock.now(), 0);
      await expect(
        users.claimForPurge(id, 'token', ctx.clock.now(), ctx.clock.now()),
      ).resolves.toBe(true);

      await expect(users.completePurge(id, 'token', ctx.clock.now())).resolves.toBe(true);

      expect(await stored(id)).not.toHaveProperty(FIELD);
    });
  });
});
