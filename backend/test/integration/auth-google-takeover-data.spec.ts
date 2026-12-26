// SPEC-001 DL-001-02, SPEC-010 BR-010-11, SPEC-008 BR-008-04: a Google link of an UNCONFIRMED
// account cancels its live data exports and puts its notification preferences back to the defaults,
// once: the clean-up is one transaction, and what is chosen after it stays. A request of an earlier
// session writes neither. A confirmed account keeps both. Real MongoDB
// through the HTTP API (TESTING §2, TS-02); storage is the fake R2 port (TS-07). Each race holds a
// REAL call, runs the link to completion in that gap and then lets the call go on (TS-06).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { NotificationPreferencesRepository } from '../../src/notifications/notification-preferences.repository.js';
import { NotificationPreferencesService } from '../../src/notifications/notification-preferences.service.js';
import { PreferenceOffEffects } from '../../src/notifications/preference-off-effects.js';
import { sealUnsubscribeToken } from '../../src/notifications/unsubscribe-token.js';
import { UnsubscribeModule } from '../../src/notifications/unsubscribe.module.js';
import { DataExportService } from '../../src/privacy/rights/data-export.service.js';
import { DataExportsRepository } from '../../src/privacy/rights/data-exports.repository.js';
import { AccountTakeoverCleanup } from '../../src/users/account-takeover-cleanup.js';
import { UsersService } from '../../src/users/users.service.js';
import { createRightsApp, oid, PASSWORD, type RightsApp } from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';

interface Registered {
  readonly id: string;
  readonly email: string;
  readonly token: string;
}

interface Listed {
  preferences: { eventType: string; channels: { enabled: boolean }[] }[];
}

const TURNED_OFF = ['PROPERTY_DATE_REMINDER', 'FOLLOWED_PROPERTY_CHANGE'];
const LINK_KEY = 'takeover-link-signing-value-for-tests';

describe('SPEC-001 the Google link of an unconfirmed account: exports and preferences', () => {
  const db = useTestDatabase();
  let app: RightsApp;
  let counter = 0;

  const server = () => app.harness.app.getHttpServer() as Parameters<typeof request>[0];
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => request(server()).get(path).set(bearer(token));
  const requestExport = (token: string) =>
    request(server()).post('/api/privacy/exports').set(bearer(token));
  const savePreferences = (token: string, eventTypes: readonly string[]) =>
    request(server())
      .put('/api/notifications/preferences')
      .set(bearer(token))
      .send({
        preferences: eventTypes.map((eventType) => ({
          eventType,
          channel: 'EMAIL',
          enabled: false,
        })),
      });

  /** An account registered by e-mail and password whose address was never confirmed. */
  async function register(): Promise<Registered> {
    counter += 1;
    const email = `link-${counter}@example.test`;
    const response = await request(server())
      .post('/api/auth/register')
      .send({ email, password: PASSWORD, name: 'Conta Teste', acceptTerms: true })
      .expect(201);
    return {
      id: response.body.user._id as string,
      email,
      token: response.body.accessToken as string,
    };
  }

  const googleIdOf = (account: Registered) => `google-${account.id}`;

  /** The return from Google for the account's address: the link happens here. */
  const link = (account: Registered) => app.googleCodeFor(account.email, googleIdOf(account));

  /** The link, then the session of whoever signed in with Google. */
  async function signInWithGoogle(account: Registered): Promise<string> {
    const code = await link(account);
    const response = await request(server())
      .post('/api/auth/google/exchange')
      .send({ code })
      .expect(200);
    return response.body.accessToken as string;
  }

  const exportsOf = (account: Registered) =>
    app
      .collection('dataExports')
      .find({ userId: oid(account.id) })
      .sort({ requestedAt: 1, _id: 1 })
      .toArray();

  const preferencesOf = (account: Registered) =>
    app
      .collection('notificationpreferences')
      .find({ userId: oid(account.id) })
      .toArray();

  async function enabledOf(token: string): Promise<Record<string, boolean | undefined>> {
    const body = (await get(token, '/api/notifications/preferences').expect(200)).body as Listed;
    return Object.fromEntries(
      body.preferences.map((item) => [item.eventType, item.channels[0]?.enabled]),
    );
  }

  /** Holds the next call of `method` until `release` is called; `arrived` resolves when it is held. */
  function holdNext<T extends object, K extends keyof T>(target: T, method: K) {
    let arrive: () => void = () => undefined;
    let release: () => void = () => undefined;
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    const held = new Promise<void>((resolve) => (release = resolve));
    const real = (target[method] as (...args: unknown[]) => unknown).bind(target);
    vi.spyOn(target as Record<string, (...args: unknown[]) => unknown>, method as string)
      // once: a transaction that is run again goes straight through
      .mockImplementationOnce(async (...args: unknown[]) => {
        arrive();
        await held;
        return real(...args);
      });
    return { arrived, release: () => release() };
  }

  beforeAll(async () => {
    app = await createRightsApp(db, { UNSUBSCRIBE_SECRET: LINK_KEY }, undefined, undefined, [
      UnsubscribeModule,
    ]);
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    app.storage.files.clear();
    app.storage.afterStore = undefined;
    await app.collection('dataExports').deleteMany({});
  });

  describe('data exports (SPEC-010 BR-010-11)', () => {
    it('DL-001-02: a queued export is cancelled and the job builds no file for it', async () => {
      const account = await register();
      await requestExport(account.token).expect(202);

      await link(account);

      expect((await exportsOf(account)).map((row) => row['status'])).toEqual(['cancelled']);
      await app.exportJob.runBuild();
      expect(app.storage.files.size).toBe(0);
    });

    it('DL-001-02: a ready export is no longer downloadable, its file is deleted and the owner asks for a new one', async () => {
      const account = await register();
      const earlier = (await requestExport(account.token).expect(202)).body as { id: string };
      await app.exportJob.runBuild();
      expect(app.storage.files.size).toBe(1);

      const owner = await signInWithGoogle(account);

      const refused = await get(owner, `/api/privacy/exports/${earlier.id}/download`).expect(404);
      expect(refused.body).toEqual({ code: 'NOT_FOUND', context: {} });
      const fresh = (await requestExport(owner).expect(202)).body as {
        id: string;
        status: string;
      };
      expect(fresh.id).not.toBe(earlier.id);
      expect(fresh.status).toBe('queued');
      // the hourly run deletes the file of a cancelled export
      await app.exportJob.runExpiry();
      expect(app.storage.files.size).toBe(0);
      expect((await exportsOf(account))[0]).not.toHaveProperty('fileKey');
    });

    it('DL-001-02: an export that is being built when the link happens never becomes ready', async () => {
      const account = await register();
      await requestExport(account.token).expect(202);
      app.storage.afterStore = async () => {
        app.storage.afterStore = undefined;
        await link(account);
      };

      const outcome = await app.exportJob.runBuild();

      expect(outcome).toEqual({ ready: 0, failed: 0, discarded: 1 });
      expect((await exportsOf(account)).map((row) => row['status'])).toEqual(['cancelled']);
      expect(app.storage.files.size).toBe(0);
    });

    it("DL-001-02: an export request is written only at the credential version of the request's session", async () => {
      const account = await register();
      const held = holdNext(app.get(DataExportService), 'request');
      const late = requestExport(account.token).then((response) => response);
      await held.arrived;

      await link(account);
      held.release();
      const response = await late;

      expect(response.status).toBe(401);
      expect(response.body).toEqual({ code: 'UNAUTHENTICATED', context: {} });
      expect(await exportsOf(account)).toEqual([]);
    });
  });

  describe('notification preferences (SPEC-008 BR-008-04)', () => {
    it('DL-001-02: the preferences are the defaults again, with no record of the earlier choices', async () => {
      const account = await register();
      await savePreferences(account.token, TURNED_OFF).expect(200);
      expect(await preferencesOf(account)).toHaveLength(2);

      const owner = await signInWithGoogle(account);

      const enabled = await enabledOf(owner);
      for (const eventType of TURNED_OFF) expect(enabled[eventType]).toBe(true);
      expect(await preferencesOf(account)).toEqual([]);
      const mine = await get(owner, '/api/privacy/my-data').expect(200);
      expect(mine.body.notificationPreferences).toEqual({ items: [] });
    });

    it("DL-001-02: a preferences save is written only at the credential version of the request's session", async () => {
      const account = await register();
      const held = holdNext(app.get(NotificationPreferencesService), 'update');
      const late = savePreferences(account.token, TURNED_OFF).then((response) => response);
      await held.arrived;

      await link(account);
      held.release();
      const response = await late;

      expect(response.status).toBe(401);
      expect(response.body).toEqual({ code: 'UNAUTHENTICATED', context: {} });
      expect(await preferencesOf(account)).toEqual([]);
    });

    it('DL-001-02: a save whose transaction is open when the link commits writes nothing', async () => {
      const account = await register();
      // runs inside the transaction of the save, after its rows are written and before it commits
      const held = holdNext(app.get(PreferenceOffEffects), 'run');
      const late = savePreferences(account.token, ['FOLLOWED_PROPERTY_CHANGE']).then(
        (response) => response,
      );
      await held.arrived;

      await link(account);
      held.release();
      const response = await late;

      expect(response.status).toBe(401);
      expect(await preferencesOf(account)).toEqual([]);
    });
  });

  describe('a confirmed account that adds Google (BR-001-10)', () => {
    it('BR-001-10: keeps its ready export and its preferences', async () => {
      const account = await register();
      const token = app.harness.mailbox.verificationEmails.find(
        (sent) => sent.email === account.email,
      )?.token;
      await request(server()).post('/api/auth/verify-email').send({ token }).expect(200);
      await savePreferences(account.token, TURNED_OFF).expect(200);
      const earlier = (await requestExport(account.token).expect(202)).body as { id: string };
      await app.exportJob.runBuild();

      const owner = await signInWithGoogle(account);

      await get(owner, `/api/privacy/exports/${earlier.id}/download`).expect(200);
      const enabled = await enabledOf(owner);
      for (const eventType of TURNED_OFF) expect(enabled[eventType]).toBe(false);
      // and the session it had before keeps working for both writes
      await savePreferences(account.token, ['SAVED_FILTER_NEW_PROPERTIES']).expect(200);
      const again = await requestExport(account.token).expect(202);
      expect(again.body.id).toBe(earlier.id);
    });
  });

  describe('a clean-up that does not complete at the link (DL-001-02)', () => {
    it('DL-001-02: no session is issued until it has, and the next sign-in completes it', async () => {
      const account = await register();
      await savePreferences(account.token, TURNED_OFF).expect(200);
      const earlier = (await requestExport(account.token).expect(202)).body as { id: string };
      await app.exportJob.runBuild();
      const cancel = vi
        .spyOn(app.get(DataExportsRepository), 'cancelLiveOf')
        .mockRejectedValue(new Error('write failed'));

      await expect(link(account)).rejects.toThrow('write failed');
      // the account is linked by now, so a later sign-in is an ordinary one
      const code = await link(account);
      await request(server()).post('/api/auth/google/exchange').send({ code }).expect(500);
      expect(await app.collection('sessions').countDocuments({ userId: oid(account.id) })).toBe(1);
      expect((await exportsOf(account))[0]?.['status']).toBe('ready');
      cancel.mockRestore();

      const owner = await signInWithGoogle(account);

      await get(owner, `/api/privacy/exports/${earlier.id}/download`).expect(404);
      expect(await preferencesOf(account)).toEqual([]);
    });

    it('DL-001-02: once complete it is not run again: what the owner then chooses stays', async () => {
      const account = await register();
      const owner = await signInWithGoogle(account);
      await savePreferences(owner, TURNED_OFF).expect(200);
      const mine = (await requestExport(owner).expect(202)).body as { id: string };

      const later = await signInWithGoogle(account);

      expect(await preferencesOf(account)).toHaveLength(2);
      expect((await requestExport(later).expect(202)).body.id).toBe(mine.id);
    });
  });

  describe('the clean-up runs whole and once (DL-001-02)', () => {
    const unsubscribe = (account: Registered) =>
      request(server())
        .post('/api/unsubscribe/one-click')
        .send({ token: sealUnsubscribeToken(LINK_KEY, account.id, 'reminder') });

    const markOf = async (account: Registered) =>
      (await app.collection('users').findOne({ _id: oid(account.id) }))?.['takeoverCleanupDue'];

    const failOnce = (part: 'exports' | 'preferences') => {
      const failure = new Error('write failed');
      if (part === 'exports') {
        vi.spyOn(app.get(DataExportsRepository), 'cancelLiveOf').mockRejectedValueOnce(failure);
      } else {
        vi.spyOn(
          app.get(NotificationPreferencesRepository),
          'deleteAllOfAccountByTakeover',
        ).mockRejectedValueOnce(failure);
      }
    };

    it.each(['exports', 'preferences'] as const)(
      'DL-001-02: when its %s part fails, nothing is removed and it stays owed',
      async (part) => {
        const account = await register();
        await savePreferences(account.token, TURNED_OFF).expect(200);
        await requestExport(account.token).expect(202);
        await app.exportJob.runBuild();
        failOnce(part);

        await expect(link(account)).rejects.toThrow('write failed');

        expect(await preferencesOf(account)).toHaveLength(2);
        expect((await exportsOf(account)).map((row) => row['status'])).toEqual(['ready']);
        expect(await markOf(account)).toBe(true);

        await signInWithGoogle(account);

        expect(await preferencesOf(account)).toEqual([]);
        expect((await exportsOf(account)).map((row) => row['status'])).toEqual(['cancelled']);
        expect(await markOf(account)).toBeUndefined();
      },
    );

    it('DL-001-02: when it fails after both parts have run, nothing is removed and it stays owed', async () => {
      const account = await register();
      await savePreferences(account.token, TURNED_OFF).expect(200);
      await requestExport(account.token).expect(202);
      await app.exportJob.runBuild();
      const users = app.get(UsersService);
      const complete = users.completeTakeoverCleanup.bind(users);
      vi.spyOn(users, 'completeTakeoverCleanup').mockImplementationOnce((userId, remove) =>
        complete(userId, async (session) => {
          await remove(session);
          throw new Error('write failed');
        }),
      );
      const cancel = vi.spyOn(app.get(DataExportsRepository), 'cancelLiveOf');
      const reset = vi.spyOn(
        app.get(NotificationPreferencesRepository),
        'deleteAllOfAccountByTakeover',
      );

      await expect(link(account)).rejects.toThrow('write failed');

      expect(cancel).toHaveBeenCalledTimes(1);
      expect(reset).toHaveBeenCalledTimes(1);
      expect(await preferencesOf(account)).toHaveLength(2);
      expect((await exportsOf(account)).map((row) => row['status'])).toEqual(['ready']);
      expect(await markOf(account)).toBe(true);
    });

    it('BR-008-12: an unsubscribe made while it is owed completes it first, and stays', async () => {
      const account = await register();
      await savePreferences(account.token, ['FOLLOWED_PROPERTY_CHANGE']).expect(200);
      failOnce('exports');
      await expect(link(account)).rejects.toThrow('write failed');

      await unsubscribe(account).expect(204);
      const owner = await signInWithGoogle(account);

      const enabled = await enabledOf(owner);
      expect(enabled['PROPERTY_DATE_REMINDER']).toBe(false);
      expect(enabled['FOLLOWED_PROPERTY_CHANGE']).toBe(true);
      expect(await preferencesOf(account)).toMatchObject([
        { eventType: 'PROPERTY_DATE_REMINDER', history: [{ source: 'ONE_CLICK' }] },
      ]);
    });

    it('DL-001-02: a run that comes after another has completed it removes nothing', async () => {
      const account = await register();
      // the link's own run, held with the account as it was then
      const held = holdNext(app.get(AccountTakeoverCleanup), 'finish');
      const first = link(account);
      await held.arrived;
      const owner = await signInWithGoogle(account);
      await savePreferences(owner, TURNED_OFF).expect(200);
      const mine = (await requestExport(owner).expect(202)).body as { id: string };

      held.release();
      await first;

      expect(await preferencesOf(account)).toHaveLength(2);
      expect((await exportsOf(account)).map((row) => [String(row['_id']), row['status']])).toEqual([
        [mine.id, 'queued'],
      ]);
    });

    it('DL-001-02: two sign-ins at once complete it once, and both get a session', async () => {
      const account = await register();
      failOnce('preferences');
      await expect(link(account)).rejects.toThrow('write failed');
      const marked = await app.get(UsersService).findById(account.id);
      if (!marked) throw new Error('no account');
      const reset = vi.spyOn(
        app.get(NotificationPreferencesRepository),
        'deleteAllOfAccountByTakeover',
      );
      reset.mockClear(); // the link's own call is not counted

      const sessions = await Promise.all([
        app.authService.startSession(marked),
        app.authService.startSession(marked),
      ]);

      expect(reset).toHaveBeenCalledTimes(1);
      for (const session of sessions) {
        await get(session.accessToken, '/api/auth/me').expect(200);
      }
    });
  });
});
