// BR-001-21, BR-001-22: recovery e-mails are limited per account (one every 2 minutes, 5 per hour),
// on a real MongoDB (TS-02): the atomic claim, what survives a restart, and who can see the stored
// instants. Time is the harness's FakeClock (TS-06), the mailer a fake (TS-07).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { type Model, Schema, Types } from 'mongoose';
import request from 'supertest';
import { AuthService } from '../../src/auth/auth.service.js';
import { AccountTokenService } from '../../src/auth/tokens/account-token.service.js';
import {
  claimRecoveryEmail,
  type RecoveryEmailEntry,
  releaseRecoveryEmailWait,
} from '../../src/users/domain/recovery-email-limit.js';
import { UserEntity, UserSchema, type UserDocument } from '../../src/users/schemas/user.schema.js';
import { UsersService } from '../../src/users/users.service.js';
import { HOUR, MINUTE } from '../fakes/fake-clock.js';
import { AUTH_TEST_START, type AuthTestApp, createAuthTestApp } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';

const PASSWORD = 'correct horse battery';
const FIELD = 'recoveryEmailSentAt';

interface Stored {
  updatedAt: Date;
  recoveryEmailSentAt?: { at: Date; waitReleased: boolean }[];
}

describe('recovery e-mails per account (BR-001-21, BR-001-22)', () => {
  const db = useTestDatabase();
  let ctx: AuthTestApp;
  let users: UsersService;
  let auth: AuthService;
  let model: Model<UserDocument>;
  let counter = 0;

  const server = () => ctx.app.getHttpServer();
  const stored = async (id: string): Promise<Stored> =>
    (await model.collection.findOne({ _id: new Types.ObjectId(id) })) as unknown as Stored;
  const linksOf = (id: string) =>
    model.db
      .collection('accountTokens')
      .find({ userId: new Types.ObjectId(id), purpose: 'account_recovery', usedAt: null })
      .toArray();
  const sentTo = (email: string) =>
    ctx.mailbox.passwordResetEmails.filter((mail) => mail.email === email);

  async function account() {
    counter += 1;
    const email = `recovery-${counter}@example.test`;
    const user = await users.createLocalAccount(
      { email, name: 'Ana Teste', password: PASSWORD },
      ctx.clock.now(),
    );
    await users.activateAccount(user._id.toString());
    return { id: user._id.toString(), email };
  }

  async function ask(email: string) {
    const response = await request(server())
      .post('/api/auth/reset-password-request')
      .set('X-Forwarded-For', `198.51.100.${(counter += 1) % 250}`)
      .send({ email });
    await auth.flushDeliveries();
    return { status: response.status, body: response.body as unknown };
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp(db);
    users = ctx.moduleRef.get(UsersService);
    auth = ctx.moduleRef.get(AuthService);
    model = ctx.moduleRef.get(getModelToken(UserEntity.name));
    await model.db.syncIndexes();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('the claim', () => {
    it('of many claims at the same moment exactly one wins', async () => {
      const { id } = await account();
      const now = ctx.clock.now();

      const results = await Promise.all(
        Array.from({ length: 25 }, () => users.claimRecoveryEmail(id, now)),
      );

      expect(results.filter(Boolean)).toHaveLength(1);
      expect((await stored(id)).recoveryEmailSentAt).toEqual([{ at: now, waitReleased: false }]);
    });

    it('of many claims for the 5th place of an hour exactly one wins, and a 6th none', async () => {
      const { id } = await account();
      const start = ctx.clock.now().getTime();
      const at = (minutes: number) => new Date(start + minutes * MINUTE);
      for (const minute of [0, 2, 4, 6]) {
        await expect(users.claimRecoveryEmail(id, at(minute))).resolves.toBe(true);
      }

      const fifth = await Promise.all(
        Array.from({ length: 25 }, () => users.claimRecoveryEmail(id, at(8))),
      );

      expect(fifth.filter(Boolean)).toHaveLength(1);
      await expect(users.claimRecoveryEmail(id, at(10))).resolves.toBe(false);
      expect((await stored(id)).recoveryEmailSentAt).toHaveLength(5);
    });

    it('holds for 2 minutes to the millisecond and counts an entry for 1 hour', async () => {
      const { id } = await account();
      const start = ctx.clock.now().getTime();
      const claim = (ms: number) => users.claimRecoveryEmail(id, new Date(start + ms));

      await expect(claim(0)).resolves.toBe(true);
      await expect(claim(2 * MINUTE - 1)).resolves.toBe(false);
      await expect(claim(2 * MINUTE)).resolves.toBe(true);
      for (const minute of [10, 20, 30]) await expect(claim(minute * MINUTE)).resolves.toBe(true);
      await expect(claim(HOUR - 1)).resolves.toBe(false);
      await expect(claim(HOUR)).resolves.toBe(true);

      const entries = (await stored(id)).recoveryEmailSentAt ?? [];
      expect(entries.map((entry) => entry.at.getTime() - start)).toEqual(
        [2, 10, 20, 30, 60].map((minute) => minute * MINUTE),
      );
    });

    it('a release marks only the entry of that claim, and it still counts', async () => {
      const { id } = await account();
      const now = ctx.clock.now();
      await users.claimRecoveryEmail(id, now);
      await users.releaseRecoveryEmailWait(id, now);
      await expect(users.claimRecoveryEmail(id, now)).resolves.toBe(true); // the same instant
      await users.releaseRecoveryEmailWait(id, new Date(now.getTime() - 1));

      expect((await stored(id)).recoveryEmailSentAt).toEqual([
        { at: now, waitReleased: true },
        { at: now, waitReleased: false },
      ]);
      await expect(users.claimRecoveryEmail(id, now)).resolves.toBe(false);
    });

    it('failed sends count toward the 5 per hour', async () => {
      const { id } = await account();
      const now = ctx.clock.now();
      for (let request = 0; request < 5; request += 1) {
        await expect(users.claimRecoveryEmail(id, now)).resolves.toBe(true);
        await users.releaseRecoveryEmailWait(id, now);
      }

      await expect(users.claimRecoveryEmail(id, now)).resolves.toBe(false);

      expect((await stored(id)).recoveryEmailSentAt).toEqual(
        Array.from({ length: 5 }, () => ({ at: now, waitReleased: true })),
      );
    });

    // The query and the pure functions (domain/recovery-email-limit.ts, which the unit fake uses)
    // are one rule written twice: the same steps must give the same answers and entries.
    it('answers and stores what the domain functions do, step by step', async () => {
      const { id } = await account();
      const start = ctx.clock.now().getTime();
      const at = (ms: number) => new Date(start + ms);
      type Step = ['claim' | 'release', number];
      const steps: Step[] = [
        ['claim', 0],
        ['claim', 2 * MINUTE - 1],
        ['claim', 2 * MINUTE], // exactly 2 minutes
        ['release', 2 * MINUTE],
        ['claim', 2 * MINUTE], // released: the same instant
        ['release', 7 * MINUTE], // no claim of that instant
        ['claim', 10 * MINUTE],
        ['claim', 20 * MINUTE],
        ['claim', 30 * MINUTE], // 5 entries held
        ['claim', HOUR - 1],
        ['claim', HOUR], // exactly 1 hour after the first
        ['claim', HOUR + 2 * MINUTE - 1],
        ['claim', HOUR + 2 * MINUTE], // exactly 1 hour after the next two
        ['release', HOUR + 2 * MINUTE],
        ['claim', HOUR + 2 * MINUTE],
        ['claim', HOUR + 10 * MINUTE], // exactly 1 hour after one more, with room to spare
        ['claim', 3 * HOUR],
      ];
      let entries: readonly RecoveryEmailEntry[] = [];
      const answers: boolean[] = [];

      for (const [step, ms] of steps) {
        if (step === 'claim') {
          const claimed = claimRecoveryEmail(entries, at(ms));
          entries = claimed ?? entries;
          answers.push(claimed !== null);
          await expect(users.claimRecoveryEmail(id, at(ms)), `claim at ${ms}`).resolves.toBe(
            claimed !== null,
          );
        } else {
          entries = releaseRecoveryEmailWait(entries, at(ms));
          await users.releaseRecoveryEmailWait(id, at(ms));
        }
        expect((await stored(id)).recoveryEmailSentAt, `${step} at ${ms}`).toEqual(entries);
      }
      // Both answers occur, so the comparison is not of two rules that only say yes.
      expect(new Set(answers)).toEqual(new Set([true, false]));
    });

    it('writes nothing for an account that is not active, and does not touch updatedAt', async () => {
      const { id } = await account();
      const before = (await stored(id)).updatedAt;
      await users.claimRecoveryEmail(id, ctx.clock.now());
      await users.releaseRecoveryEmailWait(id, ctx.clock.now());
      expect((await stored(id)).updatedAt).toEqual(before);

      const closed = await account();
      await model.collection.updateOne(
        { _id: new Types.ObjectId(closed.id) },
        { $set: { status: 'closed' } },
      );

      await expect(users.claimRecoveryEmail(closed.id, ctx.clock.now())).resolves.toBe(false);
      expect(await stored(closed.id)).not.toHaveProperty(FIELD);
    });
  });

  describe('the request', () => {
    it('answers the same over the limit, sends nothing and leaves the link alone', async () => {
      const { id, email } = await account();
      const first = await ask(email);
      const links = await linksOf(id);

      const second = await ask(email);

      expect(second).toEqual(first);
      expect(second).toEqual(await ask('nobody@example.test'));
      expect(sentTo(email)).toHaveLength(1);
      expect(await linksOf(id)).toEqual(links);
    });

    it('of many requests at the same moment exactly one sends an e-mail', async () => {
      const { id, email } = await account();

      await Promise.all(Array.from({ length: 10 }, () => auth.requestPasswordReset(email)));
      await auth.flushDeliveries();

      expect(sentTo(email)).toHaveLength(1);
      expect(await linksOf(id)).toHaveLength(1);
    });

    it('a new service instance on the same database still sees the limit', async () => {
      const { id, email } = await account();
      await ask(email);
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
        await expect(fresh.claimRecoveryEmail(id, ctx.clock.now())).resolves.toBe(false);
      } finally {
        await restarted.close();
      }
    });

    /** A second request whose send is reported as failed: the two links the account then has. */
    async function failSecondSend() {
      const { id, email } = await account();
      await ask(email);
      const earlier = sentTo(email)[0]?.token ?? '';
      ctx.clock.advance(2 * MINUTE);
      const failing = vi
        .spyOn(ctx.mailbox, 'sendPasswordResetEmail')
        .mockRejectedValueOnce(new Error('smtp down'));
      await ask(email);
      const unsent = failing.mock.calls[0]?.[1] ?? '';
      failing.mockRestore();
      return { id, email, earlier, unsent };
    }
    const works = async (token: string) =>
      (await ctx.moduleRef.get(AccountTokenService).consume(token, 'account_recovery')) !== null;

    it('after a send that fails, the earlier link and the new one both still work', async () => {
      const { id, earlier, unsent } = await failSecondSend();

      expect((await stored(id)).recoveryEmailSentAt?.map((entry) => entry.waitReleased)).toEqual([
        false,
        true,
      ]);
      expect(await works(earlier)).toBe(true);
      expect(await works(unsent)).toBe(true);
    });

    it('a failed send releases only the wait, and the next sent link supersedes both', async () => {
      const { id, email, earlier, unsent } = await failSecondSend();

      await ask(email); // at once

      expect(sentTo(email)).toHaveLength(2);
      expect(await linksOf(id)).toHaveLength(1);
      expect(await works(earlier)).toBe(false);
      expect(await works(unsent)).toBe(false);
      expect(await works(sentTo(email)[1]?.token ?? '')).toBe(true);
    });
  });

  describe('who sees the stored instants', () => {
    async function claimed() {
      const who = await account();
      await users.claimRecoveryEmail(who.id, ctx.clock.now());
      return who;
    }

    it('no read of the account document carries them', async () => {
      const { id, email } = await claimed();
      await model.collection.updateOne(
        { _id: new Types.ObjectId(id) },
        { $set: { providers: ['local', 'google'], googleId: `g-${id}` } },
      );

      const reads = [
        await users.findById(id),
        await users.findByIdFull(id),
        await users.findByEmail(email),
        await users.findByGoogleId(`g-${id}`),
        await users.validatePassword(email, PASSWORD),
        await users.updateProfile(id, { name: 'Ana Nova' }),
        await users.update(id, { name: 'Ana Outra' }),
        ...(await users.findAll()),
        await users.findAccountRecord(id),
      ];

      expect(reads.every(Boolean)).toBe(true);
      expect(JSON.stringify(reads)).not.toContain(FIELD);
    });

    it('no HTTP answer carries them, the sign-in and /auth/me included', async () => {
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
      const now = ctx.clock.now();
      await users.releaseRecoveryEmailWait(id, now);
      await users.claimRecoveryEmail(id, now);

      await expect(users.recoveryEmailRequests(id)).resolves.toEqual([
        { at: now, waitReleased: true },
        { at: now, waitReleased: false },
      ]);
      await expect(users.recoveryEmailRequests((await account()).id)).resolves.toEqual([]);
      await expect(users.recoveryEmailRequests('64b0000000000000000000ff')).resolves.toEqual([]);
    });

    it('the purge removes them with the rest (BR-010-15)', async () => {
      const { id } = await claimed();
      await users.closeAccount(id, ctx.clock.now(), 0);
      await expect(
        users.claimForPurge(id, 'token', ctx.clock.now(), AUTH_TEST_START),
      ).resolves.toBe(true);

      await expect(users.completePurge(id, 'token', ctx.clock.now())).resolves.toBe(true);

      expect(await stored(id)).not.toHaveProperty(FIELD);
    });

    it('a new account has no such field', async () => {
      const { id } = await account();

      expect(await stored(id)).not.toHaveProperty(FIELD);
    });
  });

  // AR-28: a release without this field reads and saves the same documents.
  it('a schema without the field loads and saves a document and leaves it in place', async () => {
    const { id } = await account();
    await users.claimRecoveryEmail(id, ctx.clock.now());
    const earlier = model.db.model(
      'EarlierUser',
      new Schema({ email: String, name: String }, { collection: 'users', strict: true }),
    );

    const document = await earlier.findById(id).orFail().exec();
    document.set('name', 'Ana Antes');
    await document.save();

    expect((await stored(id)).recoveryEmailSentAt).toHaveLength(1);
  });
});
