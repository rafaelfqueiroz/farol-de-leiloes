// SPEC-009 BR-009-15..BR-009-17, SPEC-010 BR-010-15, issue #9 question Q7 (TS-08): the free text an
// admin wrote about an account (the reason of a deactivation, the note of a reactivation) is removed
// when that account is purged, while the history keeps the admin, the action and the time. Through the
// real API and the real purge job on MongoDB (a replica set: the changes are transactions, ADR-006).
// Time is the harness's FakeClock (TS-06); every name and text is fake (TS-27).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AdminAccountsModule } from '../../src/admin-accounts/admin-accounts.module.js';
import { PersonalDataRegistry } from '../../src/privacy/registry/personal-data-registry.js';
import { RemindersService } from '../../src/reminders/reminders.service.js';
import { UsersService } from '../../src/users/users.service.js';
import { DAY, MINUTE } from '../fakes/fake-clock.js';
import {
  createRightsApp,
  nextOrigin,
  oid,
  PASSWORD,
  type RightsApp,
} from '../support/privacy-rights-app.js';
import type { TestAccount } from '../isolation/support/isolation-app.js';
import { useTestDatabase } from '../support/test-database.js';

interface HistoryEntry {
  readonly action: string;
  readonly adminId: string;
  readonly adminName: string | null;
  readonly reason: string | null;
  readonly at: string;
}

describe('BR-010-15 / BR-009-17: the purge removes the reason text and keeps the history', () => {
  const db = useTestDatabase();
  let app: RightsApp;

  beforeAll(async () => {
    app = await createRightsApp(db, {}, undefined, undefined, [AdminAccountsModule]);
    await app.harness.moduleRef.get<Connection>(getConnectionToken()).syncIndexes();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function admin(label: string, name = 'Admin Ficticio'): Promise<TestAccount> {
    const account = await app.signUp(label, name);
    await app.makeAdmin(account);
    return account;
  }

  /** A new session of the account: the older ones are dead after a deactivation or 7 days. */
  async function signedIn(account: TestAccount): Promise<TestAccount> {
    const res = await app.signIn(account.email).expect(200);
    return { ...account, token: (res.body as { accessToken: string }).accessToken };
  }

  const deactivation = (by: TestAccount, id: string, reason: string) =>
    app.as(by).post(`/api/admin/accounts/${id}/deactivate`).send({ reason });
  const reactivation = (by: TestAccount, id: string, note?: string) =>
    app
      .as(by)
      .post(`/api/admin/accounts/${id}/reactivate`)
      .send(note === undefined ? {} : { note });

  const historyOf = async (by: TestAccount, id: string): Promise<HistoryEntry[]> => {
    const res = await app.as(by).get(`/api/admin/accounts/${id}`).expect(200);
    return (res.body as { history: HistoryEntry[] }).history;
  };

  const storedEvents = (id: string) =>
    app
      .collection('accountStatusEvents')
      .find({ userId: oid(id) })
      .sort({ at: 1, _id: 1 })
      .toArray();

  async function closeOwnAccount(account: TestAccount): Promise<void> {
    await app
      .as(account)
      .post('/api/privacy/delete-account')
      .set('X-Forwarded-For', nextOrigin())
      .send({ password: PASSWORD, confirm: true })
      .expect(200);
  }

  async function purgeAfterTheWindow(): Promise<void> {
    app.harness.clock.advance(30 * DAY);
    expect(await app.purgeJob.run()).toMatchObject({ purged: 1, failed: 0 });
  }

  describe('an account with a history is closed and purged', () => {
    const TEXTS = ['Zebrafina-motivo-um', 'Zebrafina-nota-um', 'Zebrafina-motivo-dois'];
    const OTHER_TEXT = 'Girassol-motivo-de-outra-conta';
    let boss: TestAccount;
    let target: TestAccount;
    let other: TestAccount;
    let times: Date[];
    let exported: Record<string, unknown>;

    beforeAll(async () => {
      boss = await admin('chefe');
      target = await app.signUp('alvo', 'Pessoa Alvo');
      other = await app.signUp('outra', 'Pessoa Outra');
      times = [];
      const step = async (call: () => PromiseLike<{ status: number }>) => {
        app.harness.clock.advance(MINUTE);
        times.push(app.harness.clock.now());
        expect((await call()).status).toBe(200);
      };
      await step(() => deactivation(boss, target.id, TEXTS[0] as string));
      await step(() => reactivation(boss, target.id, TEXTS[1]));
      await step(() => deactivation(boss, target.id, TEXTS[2] as string));
      await step(() => reactivation(boss, target.id)); // no note
      await deactivation(boss, other.id, OTHER_TEXT).expect(200);

      const fresh = await signedIn(target);
      await app.as(fresh).post('/api/privacy/exports').expect(202);
      await app.exportJob.runBuild();
      exported = app.storage.onlyFile() as Record<string, unknown>;
      await closeOwnAccount(fresh);
    });

    it('before the purge the record shows every text, and an empty note as empty', async () => {
      expect((await historyOf(boss, target.id)).map((entry) => entry.reason)).toEqual([
        '',
        TEXTS[2],
        TEXTS[1],
        TEXTS[0],
      ]);
      expect((await app.scan(TEXTS)).length).toBeGreaterThan(0); // the scan is not vacuous
    });

    it('SC-27: the export is as before: the history and its texts are not in it', () => {
      expect(Object.keys(exported).sort()).toEqual(
        [
          'schemaVersion',
          'generatedAt',
          'account',
          'sessions',
          'accountTokens',
          'favorites',
          'savedFilterAlerts',
          'savedFilters',
          'reminders',
          'notificationLogs',
          'notificationPreferences',
          'acceptances',
          'dataExports',
          'actorPseudonyms',
        ].sort(),
      );
      const text = JSON.stringify(exported);
      for (const reason of TEXTS) expect(text).not.toContain(reason);
    });

    it('after the real purge run NO document of any collection holds a reason or a note of the account', async () => {
      await purgeAfterTheWindow();

      expect(await app.scan(TEXTS)).toEqual([]);
    });

    it('BR-009-16, BR-009-17: every entry stays with its admin, action and time', async () => {
      const events = await storedEvents(target.id);

      expect(events.map((e) => [e['action'], String(e['adminUserId']), e['at']])).toEqual([
        ['deactivated', boss.id, times[0]],
        ['reactivated', boss.id, times[1]],
        ['deactivated', boss.id, times[2]],
        ['reactivated', boss.id, times[3]],
      ]);
    });

    it('the record of the purged account says reason null where a text was removed, and keeps an empty note empty', async () => {
      const history = await historyOf(await signedIn(boss), target.id);

      expect(history.map((e) => [e.action, e.reason, e.adminId, e.adminName])).toEqual([
        ['reactivated', '', boss.id, 'Admin Ficticio'],
        ['deactivated', null, boss.id, 'Admin Ficticio'],
        ['reactivated', null, boss.id, 'Admin Ficticio'],
        ['deactivated', null, boss.id, 'Admin Ficticio'],
      ]);
    });

    it('the reasons of another account survive', async () => {
      const history = await historyOf(await signedIn(boss), other.id);

      expect(history.map((e) => e.reason)).toEqual([OTHER_TEXT]);
    });

    it('BR-010-15: purging the same account again (the residue sweep, a retry) removes nothing more and fails nothing', async () => {
      const registry = app.get(PersonalDataRegistry);
      const before = await storedEvents(target.id);

      for (let attempt = 0; attempt < 2; attempt += 1) {
        expect(await registry.purge(target.id)).toMatchObject({ accountStatusReasons: 0 });
      }

      expect(await storedEvents(target.id)).toEqual(before);
      expect((await historyOf(await signedIn(boss), other.id))[0]?.reason).toBe(OTHER_TEXT);
    });
  });

  it('a purge that cannot delete the reasons does not mark the account purged; the next run converges', async () => {
    const boss = await admin('falha-chefe');
    const target = await app.signUp('falha-alvo');
    await deactivation(boss, target.id, 'Tucano-motivo-da-falha').expect(200);
    await reactivation(boss, target.id).expect(200);
    await closeOwnAccount(await signedIn(target));
    const provider = app
      .get(PersonalDataRegistry)
      .providers()
      .find((entry) => entry.name === 'accountStatusReasons');
    expect(provider).toBeDefined();
    const fault = vi
      .spyOn(provider as NonNullable<typeof provider>, 'purge')
      .mockRejectedValueOnce(new Error('the database is down'));
    app.harness.clock.advance(30 * DAY);

    expect(await app.purgeJob.run()).toMatchObject({ purged: 0, failed: 1 });
    expect((await app.users.findById(target.id).lean().exec())?.purgedAt).toBeUndefined();
    fault.mockRestore();
    app.harness.clock.advance(MINUTE);

    expect(await app.purgeJob.run()).toMatchObject({ purged: 1, failed: 0 });
    expect(await app.scan(['Tucano-motivo-da-falha'])).toEqual([]);
  });

  it('purging an admin removes what was written ABOUT them and nothing they wrote about others', async () => {
    const boss = await admin('chefe-mor');
    const leaving = await admin('admin-que-sai', 'Admin Que Sai');
    const bystander = await app.signUp('terceiro');
    await deactivation(leaving, bystander.id, 'Orquidea-escrito-pelo-admin-que-sai').expect(200);
    await deactivation(boss, leaving.id, 'Samambaia-escrito-sobre-o-admin').expect(200);
    await reactivation(boss, leaving.id).expect(200);
    await closeOwnAccount(await signedIn(leaving));

    await purgeAfterTheWindow();

    expect(await app.scan(['Samambaia-escrito-sobre-o-admin'])).toEqual([]);
    const history = await historyOf(await signedIn(boss), bystander.id);
    expect(history.map((e) => [e.reason, e.adminId, e.adminName])).toEqual([
      ['Orquidea-escrito-pelo-admin-que-sai', leaving.id, null],
    ]);
  });

  describe('a purge cannot race a new reason of the same account (only CLOSED accounts are purged)', () => {
    it('a closed account takes no deactivation and no reactivation, so no new text is ever written for it', async () => {
      const boss = await admin('fechada-chefe');
      const target = await app.signUp('fechada');
      await closeOwnAccount(target);

      await deactivation(boss, target.id, 'Cacto-motivo-tarde-demais').expect(409);
      await reactivation(boss, target.id, 'Cacto-nota-tarde-demais').expect(409);

      expect(await app.scan(['Cacto-'])).toEqual([]);
      expect(await storedEvents(target.id)).toEqual([]);
    });

    /** Holds the NEXT status write of `method` before it runs, inside the change's transaction. */
    function holdBeforeStatusWrite(method: 'deactivateAccount' | 'reactivateAccount') {
      const users = app.get(UsersService);
      const original = users[method].bind(users);
      let reached!: () => void;
      const reachedIt = new Promise<void>((resolve) => (reached = resolve));
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      vi.spyOn(users, method).mockImplementationOnce(async (userId, options) => {
        reached();
        await held;
        return original(userId, options);
      });
      return { reachedIt, release };
    }

    const closeNow = async (id: string) => {
      const users = app.get(UsersService);
      const stored = await app.users.findById(id).lean().exec();
      return users.closeAccount(id, app.harness.clock.now(), stored?.credentialVersion ?? 0);
    };

    it('a closure that commits while a deactivation is in flight refuses it: no status, event or reason', async () => {
      const boss = await admin('corre-chefe');
      const target = await app.signUp('corre-desativa');
      const hold = holdBeforeStatusWrite('deactivateAccount');

      const inFlight = deactivation(boss, target.id, 'Bromelia-motivo-em-voo').then((res) => res);
      await hold.reachedIt;
      expect(await closeNow(target.id)).toBe('closed');
      expect(await app.purgeJob.purgeAccount(target.id)).toBe('purged');
      hold.release();

      expect((await inFlight).status).toBe(409);
      expect(await app.scan(['Bromelia-'])).toEqual([]);
      expect(await storedEvents(target.id)).toEqual([]);
    });

    it('a closure that commits while a reactivation is in flight refuses it too', async () => {
      const boss = await admin('corre2-chefe');
      const target = await app.signUp('corre-reativa');
      await deactivation(boss, target.id, 'Begonia-motivo-antes').expect(200);
      const hold = holdBeforeStatusWrite('reactivateAccount');

      const inFlight = reactivation(boss, target.id, 'Begonia-nota-em-voo').then((res) => res);
      await hold.reachedIt;
      expect(await closeNow(target.id)).toBe('closed');
      expect(await app.purgeJob.purgeAccount(target.id)).toBe('purged');
      hold.release();

      expect((await inFlight).status).toBe(409);
      expect(await app.scan(['Begonia-'])).toEqual([]);
      expect((await storedEvents(target.id)).map((e) => e['action'])).toEqual(['deactivated']);
    });
  });
  describe('BR-009-22: an account an admin closed on its holder’s request is purged the same way', () => {
    const ASKED = 'Cravo-pedido-por-email-do-titular';
    const closure = (by: TestAccount, id: string, email: string, reason = ASKED) =>
      app.as(by).post(`/api/admin/accounts/${id}/close`).send({ reason, confirmEmail: email });

    it('the closure starts the 30 days; the purge then removes the text of the request, keeps who closed it and when, and frees the address', async () => {
      const boss = await admin('chefe-encerra');
      const target = await app.signUp('alvo-encerra', 'Pessoa Encerrada');
      await deactivation(boss, target.id, 'Motivo-desativacao-azul').expect(200);
      app.harness.clock.advance(MINUTE);
      const closedAt = app.harness.clock.now();

      await closure(boss, target.id, target.email).expect(200);

      const closed = await app.collection('users').findOne({ _id: oid(target.id) });
      expect(closed).toMatchObject({ status: 'closed', closedAt });
      expect((await historyOf(boss, target.id)).map((e) => [e.action, e.reason])).toEqual([
        ['closed', ASKED],
        ['deactivated', 'Motivo-desativacao-azul'],
      ]);
      expect((await app.scan([ASKED])).length).toBeGreaterThan(0); // the scan is not vacuous

      app.harness.clock.advance(30 * DAY);
      expect(await app.purgeJob.run()).toMatchObject({ failed: 0 }); // other closed accounts are purged too

      expect(await app.scan([ASKED, 'Motivo-desativacao-azul'])).toEqual([]);
      const events = await storedEvents(target.id);
      expect(events.map((e) => [e['action'], String(e['adminUserId'])])).toEqual([
        ['deactivated', boss.id],
        ['closed', boss.id],
      ]);
      expect(events[1]).toMatchObject({ at: closedAt, hasReason: true });
      const purged = await app.collection('users').findOne({ _id: oid(target.id) });
      expect(purged?.['purgedAt']).toBeInstanceOf(Date);
      expect(String(purged?.['email'])).toMatch(/@removed\.invalid$/); // the address is free again
    });

    it('a closure effect that failed is repeated by the purge, and the closure stood', async () => {
      const boss = await admin('chefe-repara');
      const target = await app.signUp('alvo-repara', 'Pessoa Reparada');
      await deactivation(boss, target.id, 'Motivo ficticio').expect(200);
      const reminders = app.harness.moduleRef.get(RemindersService);
      const cancel = vi
        .spyOn(reminders, 'cancelPendingOfAccount')
        .mockRejectedValueOnce(new Error('the database is down'));

      await closure(boss, target.id, target.email).expect(200);

      expect(cancel).toHaveBeenCalledTimes(1);
      expect(await app.collection('users').findOne({ _id: oid(target.id) })).toMatchObject({
        status: 'closed',
      });

      app.harness.clock.advance(30 * DAY);
      expect(await app.purgeJob.run()).toMatchObject({ failed: 0 }); // other closed accounts are purged too

      expect(cancel).toHaveBeenCalledTimes(2); // the purge repeated the step that failed
      expect(
        (await app.collection('users').findOne({ _id: oid(target.id) }))?.['purgedAt'],
      ).toBeInstanceOf(Date);
    });
  });
});
