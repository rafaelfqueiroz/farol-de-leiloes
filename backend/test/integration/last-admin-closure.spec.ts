// SPEC-009 BR-009-19 / SPEC-010 BR-010-14, issue #194: an admin closing their own account is refused
// when it would leave no active admin, and the check holds when two admins act at once. Real
// MongoDB (Testcontainers): the race is the point (TESTING §2), so the loser of two overlapping
// closures is held in a FIXED order: the first request is paused after it kept "another active
// admin" and before it closed, the second runs against it until the database has made it conflict,
// and the second's retries wait for the first to finish.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOpenApiDocument } from '../../src/openapi.js';
import { UsersService } from '../../src/users/users.service.js';
import {
  createRightsApp,
  nextOrigin,
  oid,
  PASSWORD,
  type RightsApp,
} from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';

describe('#194 closing the account of an admin keeps an active admin', () => {
  const db = useTestDatabase();
  let app: RightsApp;
  let counter = 0;

  type Who = Awaited<ReturnType<RightsApp['signUp']>>;
  const account = async (): Promise<Who> => app.signUp(`ultimo${(counter += 1)}`, 'Pessoa Teste');
  const admin = async (): Promise<Who> => {
    const who = await account();
    await app.collection('users').updateOne({ _id: oid(who.id) }, { $set: { isAdmin: true } });
    return who;
  };
  const stored = async (who: { id: string }) =>
    (await app.collection('users').findOne({ _id: oid(who.id) })) as Record<string, unknown>;
  const close = (who: Who) =>
    app
      .as(who)
      .post('/api/privacy/delete-account')
      .set('X-Forwarded-For', nextOrigin())
      .send({ password: PASSWORD, confirm: true });

  beforeAll(async () => {
    app = await createRightsApp(db);
  });

  afterAll(async () => {
    await app.close();
  });

  it('declares the refusal of the closure route in the OpenAPI document (AR-33)', () => {
    const document = createOpenApiDocument(app.harness.app);

    expect(document.paths['/api/privacy/delete-account']?.post?.responses).toHaveProperty('409');
  });

  it('refuses the only active admin: LAST_ADMIN, the account stays active and its session works', async () => {
    const alone = await admin();
    // The database is shared by the file: every other admin made by this file is deactivated first.
    await app
      .collection('users')
      .updateMany(
        { isAdmin: true, _id: { $ne: oid(alone.id) } },
        { $set: { status: 'deactivated' } },
      );

    const res = await close(alone);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'LAST_ADMIN', context: {} });
    const row = await stored(alone);
    expect(row.status ?? 'active').toBe('active');
    expect(row.closedAt).toBeUndefined();
    await app.as(alone).get('/api/auth/me').expect(200);
  });

  it('refuses it when the only other admin is deactivated: that one is no active admin', async () => {
    const [one, other] = [await admin(), await admin()];
    await app
      .collection('users')
      .updateMany(
        { isAdmin: true, _id: { $nin: [oid(one.id), oid(other.id)] } },
        { $set: { status: 'deactivated' } },
      );
    await app
      .collection('users')
      .updateOne({ _id: oid(other.id) }, { $set: { status: 'deactivated' } });

    const res = await close(one);

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'LAST_ADMIN' });
    expect((await stored(one)).status ?? 'active').toBe('active');
  });

  it('closes an admin when another active admin remains, and leaves the other one active', async () => {
    const [leaving, staying] = [await admin(), await admin()];

    await close(leaving).expect(200);

    expect((await stored(leaving)).status).toBe('closed');
    expect((await stored(staying)).status ?? 'active').toBe('active');
  });

  it('is not asked of an account that is no admin, whether or not an active admin exists', async () => {
    const plain = await account();
    await app
      .collection('users')
      .updateMany({ isAdmin: true }, { $set: { status: 'deactivated' } });

    await close(plain).expect(200);

    expect((await stored(plain)).status).toBe('closed');
  });

  it('two admins closing THEIR OWN accounts at once: one is closed, the other is refused, an active admin remains', async () => {
    const [first, second] = [await admin(), await admin()];
    await app
      .collection('users')
      .updateMany(
        { isAdmin: true, _id: { $nin: [oid(first.id), oid(second.id)] } },
        { $set: { status: 'deactivated' } },
      );
    // The gates go by ACCOUNT, not by call number: the driver may retry either request for a reason
    // of its own.
    const users = app.get(UsersService);
    const real = users.ensureAnotherActiveAdmin.bind(users);
    let held = false;
    let secondAttempts = 0;
    let arrive!: () => void;
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let finishFirst!: () => void;
    const firstFinished = new Promise<void>((resolve) => (finishFirst = resolve));
    const spy = vi
      .spyOn(users, 'ensureAnotherActiveAdmin')
      .mockImplementation(async (...args: Parameters<typeof real>) => {
        if (args[0] === first.id) {
          const answer = await real(...args);
          if (!held) {
            held = true;
            arrive();
            await released;
          }
          return answer;
        }
        secondAttempts += 1;
        if (secondAttempts > 1) await firstFinished;
        return real(...args);
      });
    try {
      const one = close(first)
        .then((res) => res)
        .finally(finishFirst);
      await arrived;
      let settled = false;
      const two = close(second).then((res) => {
        settled = true;
        return res;
      });
      // Either the second answered, or the database made it conflict and the driver is retrying it.
      await vi.waitFor(() => expect(settled || secondAttempts >= 2).toBe(true), {
        timeout: 20_000,
      });
      release();
      const [a, b] = await Promise.all([one, two]);

      expect([a.status, b.status]).toEqual([200, 409]);
      expect(b.body).toEqual({ code: 'LAST_ADMIN', context: {} });
      expect((await stored(first)).status).toBe('closed');
      expect((await stored(second)).status ?? 'active').toBe('active');
    } finally {
      spy.mockRestore();
    }
  });
});
