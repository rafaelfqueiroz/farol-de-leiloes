// SPEC-010 BR-010-15, BR-010-28, AR-31 (TS-08): the purge of closed accounts, through the real API and
// the real job on a real MongoDB. What it proves, in the owner's order of concern: after the purge a
// scan of EVERY collection for the account's name, email and phone finds nothing; the retained
// collections are untouched; the address is free again; and the races and crashes converge:
// (d) two purge workers (the run-level lock and the per-account claim), (e) a crash or fault at each
// step, (f) a sign-in of the same account during the purge, (h) a sign-up with its address before and
// after. Time is the harness's FakeClock (TS-06), the R2 port a fake (TS-07).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { PersonalDataRegistry } from '../../src/privacy/registry/personal-data-registry.js';
import { ACCOUNT_PURGE_LOCK } from '../../src/privacy/rights/account-purge.job.js';
import { ActorPseudonymService } from '../../src/privacy/rights/actor-pseudonym.service.js';
import { JobLockService } from '../../src/privacy/rights/job-lock.service.js';
import { JobExecutionService } from '../../src/common/services/job-execution.service.js';
import { UsersService } from '../../src/users/users.service.js';
import { DAY, MINUTE } from '../fakes/fake-clock.js';
import {
  createRightsApp,
  SMALL_PURGE_LIMITS,
  nextOrigin,
  oid,
  PASSWORD,
  type RightsApp,
  seedAccount,
  type SeededAccount,
} from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';

/** The collections the purge keeps on purpose (RETAINED_MODELS), by collection name. */
const RETAINED = [
  'subscriptions',
  'adminAccessLogs',
  'supportAccessGrants',
  'consents',
  'whatsappConsents',
  'maintenancewindows',
];

interface StoredUser {
  _id?: unknown;
  email?: string;
  status?: string;
  closedAt?: Date;
  purgedAt?: Date;
  purgeClaimToken?: string;
  purgeClaimUntil?: Date;
  name?: unknown;
  phone?: unknown;
  password?: unknown;
  googleId?: unknown;
  providers?: unknown;
}

describe('SPEC-010 purging closed accounts (BR-010-15)', () => {
  const db = useTestDatabase();
  let app: RightsApp;
  let counter = 0;

  const label = () => `pg${(counter += 1)}`;
  const origins = new Map<string, string>();
  const closeAccount = async (who: SeededAccount) => {
    const origin = origins.get(who.id) ?? nextOrigin();
    origins.set(who.id, origin);
    await app
      .as(who)
      .post('/api/privacy/delete-account')
      .set('X-Forwarded-For', origin)
      .send({ password: PASSWORD, confirm: true })
      .expect(200);
  };
  /** A seeded account (every kind of data) that is already closed, and not purged yet. */
  const closed = async (name: string) => {
    const who = await seedAccount(app, label(), name, '+55 11 98765-4321');
    await closeAccount(who);
    return who;
  };
  const stored = async (who: { id: string }) =>
    ((await app.collection('users').findOne({ _id: oid(who.id) })) ?? {}) as StoredUser;
  const markersOf = (who: SeededAccount) => [who.name, who.email, who.phone, '11987654321'];

  beforeAll(async () => {
    app = await createRightsApp(db, {}, undefined, SMALL_PURGE_LIMITS); // 5 per batch, 12 per run
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Purges whatever is still closed and unpurged, so a test starts with no other candidate. */
  const drain = async () => {
    app.harness.clock.advance(11 * MINUTE); // any claim a dead worker left is over
    await app.purgeJob.run();
    app.harness.clock.advance(MINUTE); // a later run is a later instant (the job log orders by it)
  };

  describe('AC: thirty days after closure a database search finds nothing', () => {
    let ana: SeededAccount;
    let bia: SeededAccount;
    let biaBefore: StoredUser;
    let before: Record<string, number>;
    const journeyId = '64b7f000000000000000aa01';

    beforeAll(async () => {
      ana = await seedAccount(app, 'ana', 'Ana Quimera Unica', '+55 11 98765-4321');
      bia = await seedAccount(app, 'bia', 'Bia Fantasma Unica', '+55 21 91234-5678');
      // A failed sign-in leaves a counter keyed by the address; a ready export leaves a file.
      await app.as(ana).post('/api/privacy/exports').expect(202);
      await app.exportJob.runBuild();
      // A pseudonym of ana in a journey, as SPEC-011/016 will create.
      await app.get(ActorPseudonymService).forPerson(journeyId, ana.id);
      // Records the purge must keep: a billing record naming her id, an admin access log row.
      await app.collection('subscriptions').insertOne({ buyerUserId: oid(ana.id), planCode: 'p' });
      await app.collection('adminAccessLogs').insertOne({ adminUserId: oid(ana.id), action: 'x' });
      // A reminder email went to her: her notification log holds her address (and bia's, hers).
      const start = app.harness.clock.now();
      app.harness.clock.advance(2 * DAY);
      await app.scheduler.processReminders();
      app.harness.clock.set(start);
      biaBefore = await stored(bia);
      app.hook.calls.length = 0;
      await closeAccount(ana);
      // A sign-in attempt of the closed account leaves a counter keyed by its address.
      await app.signIn(ana.email, 'wrong password').expect(401);
      before = {
        consents: await app.collection('consents').countDocuments({ userId: oid(ana.id) }),
        whatsapp: await app.collection('whatsappConsents').countDocuments({ userId: oid(ana.id) }),
      };
    });

    it('sanity: before the purge the scan DOES find her name, email and phone (the scan is not vacuous)', async () => {
      const hits = await app.scan(markersOf(ana));

      const where = new Set(hits.map((hit) => hit.collection));
      for (const expected of ['users', 'notificationlogs', 'accountTokens', 'loginAttempts']) {
        expect(where, expected).toContain(expected);
      }
      expect(app.storage.files.size).toBe(1);
    });

    it('BR-010-17: until the purge the address cannot be used by a new sign-up (EMAIL_ALREADY_REGISTERED)', async () => {
      const refused = await app.authService
        .register({ email: ana.email, name: 'Impostor', password: PASSWORD, acceptTerms: true })
        .catch((error: unknown) => error);

      expect(refused).toMatchObject({ code: 'EMAIL_ALREADY_REGISTERED' });
    });

    it('purges her once: the job answers the counts and records a successful run', async () => {
      app.harness.clock.advance(30 * DAY);

      const outcome = await app.purgeJob.run();

      expect(outcome).toEqual({
        purged: 1,
        skipped: 0,
        failed: 0,
        overdue: 0,
        swept: 0,
        residueDeleted: 0,
        sweepFailed: 0,
      });
      const last = await app.get(JobExecutionService).getLastOutcome('account-purge');
      expect(last).toMatchObject({ status: 'SUCCESS', runMode: 'AUTO' });
    });

    it('a scan of EVERY collection for her name, email and phone finds nothing', async () => {
      expect(await app.scan(markersOf(ana))).toEqual([]);
    });

    it('her id is gone from every collection but the retained ones and the tombstone itself', async () => {
      const hits = await app.scan([ana.id], { skip: [...RETAINED, 'users', 'jobexecutions'] });

      expect(hits).toEqual([]);
    });

    it('the tombstone keeps _id, status, closedAt and purgedAt and nothing that names her', async () => {
      const tomb = await stored(ana);

      expect(Object.keys(tomb).sort()).toEqual(
        [
          '_id',
          '__v',
          'email',
          'status',
          'closedAt',
          'purgedAt',
          'residueSweepDueAt', // when the one-day residue sweep may run (BR-010-15)
          'createdAt',
          'updatedAt',
          'credentialVersion',
          'whatsappPromptAnsweredAt',
        ].sort(),
      );
      expect(tomb).toMatchObject({
        email: `purged-${ana.id}@removed.invalid`,
        status: 'closed',
        purgedAt: app.harness.clock.now(),
      });
      for (const field of [
        'name',
        'phone',
        'googleId',
        'password',
        'providers',
        'purgeClaimToken',
      ]) {
        expect(tomb, field).not.toHaveProperty(field);
      }
    });

    it('the retained collections are untouched: acceptances, WhatsApp answers, billing, the admin log', async () => {
      // BR-010-27: the two answers seeded, none added by the sign-up.
      expect(before['whatsapp']).toBe(2);
      expect(await app.collection('consents').countDocuments({ userId: oid(ana.id) })).toBe(
        before['consents'],
      );
      expect(await app.collection('whatsappConsents').countDocuments({ userId: oid(ana.id) })).toBe(
        before['whatsapp'],
      );
      expect(
        await app.collection('subscriptions').countDocuments({ buyerUserId: oid(ana.id) }),
      ).toBe(1);
      expect(
        await app.collection('adminAccessLogs').countDocuments({ adminUserId: oid(ana.id) }),
      ).toBe(1);
    });

    it('her exports and their files are gone, and her pseudonym stays in the journey with no link to her', async () => {
      expect(app.storage.files.size).toBe(0);
      expect(await app.collection('dataExports').countDocuments({ userId: oid(ana.id) })).toBe(0);
      const labels = await app
        .collection('actorPseudonyms')
        .find({ journeyId: oid(journeyId) })
        .toArray();
      expect(labels).toHaveLength(1);
      expect(labels[0]).toMatchObject({
        userId: null,
        pseudonym: expect.stringMatching(/^p-[0-9a-f]{32}$/),
      });
    });

    it('another account is untouched', async () => {
      // (Her session expired with the 30 days that passed: a new sign-in proves she still can.)
      expect(await stored(bia)).toEqual(biaBefore);
      expect(await app.collection('favorites').countDocuments({ userId: oid(bia.id) })).toBe(1);
      expect(await app.collection('savedfilters').countDocuments({ userId: oid(bia.id) })).toBe(1);
      expect(await app.collection('reminders').countDocuments({ userId: oid(bia.id) })).toBe(1);
      expect((await app.signIn(bia.email)).status).toBe(200);
    });

    it('AC: a new account can then be created with the same email', async () => {
      const created = await app.authService.register({
        email: ana.email,
        name: 'Nova Pessoa',
        password: PASSWORD,
        acceptTerms: true,
      });

      expect(created.user._id).not.toBe(ana.id);
      expect(created.user.email).toBe(ana.email);
      expect((await stored(ana)).email).toBe(`purged-${ana.id}@removed.invalid`);
    });

    it('is idempotent: running it again purges nothing', async () => {
      expect(await app.purgeJob.run()).toEqual({
        purged: 0,
        skipped: 0,
        failed: 0,
        overdue: 0,
        swept: 0,
        residueDeleted: 0,
        sweepFailed: 0,
      });
    });
  });

  describe('(d) two purge workers', () => {
    beforeEach(drain);

    it('the run-level lock: a second run while one holds it does not run, and purges nothing', async () => {
      const who = await closed('Lock Teste');
      const locks = app.get(JobLockService);

      const inside = await locks.runLocked(ACCOUNT_PURGE_LOCK, 60_000, () => app.purgeJob.run());

      expect(inside).toEqual({ ran: true, result: null });
      expect((await stored(who)).purgedAt).toBeUndefined();
      // The lock is released afterwards: the next run purges.
      expect(await app.purgeJob.run()).toMatchObject({ purged: 1 });
    });

    it('the per-account claim: two workers on the same accounts purge each account once', async () => {
      const [x, y] = [await closed('Claim X'), await closed('Claim Y')];
      const favorites = app
        .get(PersonalDataRegistry)
        .providers()
        .find((p) => p.name === 'favorites');
      const purge = vi.spyOn(favorites as NonNullable<typeof favorites>, 'purge');

      const results = await Promise.all([
        app.purgeJob.purgeAccount(x.id),
        app.purgeJob.purgeAccount(x.id),
        app.purgeJob.purgeAccount(y.id),
        app.purgeJob.purgeAccount(y.id),
      ]);

      expect(results.filter((r) => r === 'purged')).toHaveLength(2);
      expect(results.filter((r) => r === 'skipped')).toHaveLength(2);
      // The providers ran once per account, not twice.
      expect(purge.mock.calls.map(([id]) => id).sort()).toEqual([x.id, y.id].sort());
      expect((await stored(x)).purgedAt).toBeDefined();
      expect((await stored(y)).purgedAt).toBeDefined();
      purge.mockRestore();
    });

    it('two whole runs at once purge every account exactly once between them', async () => {
      const accounts = [await closed('Run A'), await closed('Run B'), await closed('Run C')];

      const outcomes = await Promise.all([app.purgeJob.run(), app.purgeJob.run()]);

      const purged = outcomes.reduce((sum, outcome) => sum + (outcome?.purged ?? 0), 0);
      expect(purged).toBe(3);
      for (const who of accounts) {
        expect((await stored(who)).purgedAt).toBeDefined();
        expect(await app.scan(markersOf(who))).toEqual([]);
      }
    });
  });

  describe('(e) a crash or a fault at any step is repaired by the next run', () => {
    /** The registry's providers, in the order the purge runs them. */
    const providers = () => app.get(PersonalDataRegistry).providers();
    beforeEach(drain);

    it('knows the steps it injects a fault into (the providers of this app)', () => {
      expect(
        providers()
          .map((p) => p.name)
          .sort(),
      ).toEqual(
        [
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
    });

    it('a provider failing at each step leaves the account closed and unpurged with its claim released, then converges', async () => {
      for (const name of providers().map((p) => p.name)) {
        const who = await closed(`Falha em ${name}`);
        const provider = providers().find((p) => p.name === name) as NonNullable<
          ReturnType<typeof providers>[number]
        >;
        const fault = vi
          .spyOn(provider, 'purge')
          .mockRejectedValueOnce(new Error(`${name} is down`));

        app.harness.clock.advance(MINUTE); // the job log orders runs by their instant
        const failedRun = await app.purgeJob.run();

        expect(failedRun, name).toMatchObject({ purged: 0, failed: 1 });
        const midway = await stored(who);
        expect(midway.purgedAt, name).toBeUndefined();
        expect(midway.email, name).toBe(who.email); // not tombstoned: nothing half erased is marked purged
        expect(midway.purgeClaimToken, name).toBeUndefined(); // the claim was given back
        expect(
          await app.get(JobExecutionService).getLastOutcome('account-purge'),
          name,
        ).toMatchObject({ status: 'FAILED', errorCode: 'PARTIAL_FAILURE' });
        fault.mockRestore();

        app.harness.clock.advance(MINUTE);
        const repairingRun = await app.purgeJob.run();

        expect(repairingRun, name).toMatchObject({ purged: 1, failed: 0 });
        expect((await stored(who)).purgedAt, name).toBeDefined();
        expect(await app.scan(markersOf(who)), name).toEqual([]);
      }
    });

    it('a failure of the tombstone write (every provider already ran) is repaired the same way', async () => {
      const who = await closed('Falha no tombstone');
      const users = app.get(UsersService);
      const fault = vi.spyOn(users, 'completePurge').mockRejectedValueOnce(new Error('db hiccup'));

      expect(await app.purgeJob.run()).toMatchObject({ purged: 0, failed: 1 });
      expect((await stored(who)).purgedAt).toBeUndefined();
      fault.mockRestore();

      expect(await app.purgeJob.run()).toMatchObject({ purged: 1, failed: 0 });
      expect(await app.scan(markersOf(who))).toEqual([]);
    });

    it('a worker that dies holding the claim: its lease blocks others for 10 minutes, then the account is purged', async () => {
      const who = await closed('Worker morto');
      const users = app.get(UsersService);
      const registry = app.get(PersonalDataRegistry);
      // The crash: a provider fails and the claim is NOT given back (the process died).
      const release = vi.spyOn(users, 'releasePurgeClaim').mockResolvedValue(undefined);
      const fault = vi.spyOn(registry, 'purge').mockRejectedValueOnce(new Error('killed'));
      await app.purgeJob.run();
      release.mockRestore();
      fault.mockRestore();
      expect((await stored(who)).purgeClaimToken).toBeDefined();

      app.harness.clock.advance(9 * MINUTE);
      expect(await app.purgeJob.run()).toMatchObject({ purged: 0, skipped: 0 }); // not even a candidate
      expect((await stored(who)).purgedAt).toBeUndefined();

      app.harness.clock.advance(2 * MINUTE); // the lease (10 minutes) is over
      expect(await app.purgeJob.run()).toMatchObject({ purged: 1 });
      expect(await app.scan(markersOf(who))).toEqual([]);
    });

    it('a storage that cannot delete the export file fails the purge, keeps the row, and the next run finishes', async () => {
      const who = await seedAccount(app, label(), 'Arquivo preso', '+55 11 98765-4321');
      await app.as(who).post('/api/privacy/exports').expect(202);
      await app.exportJob.runBuild();
      await closeAccount(who);
      app.storage.failDeletes = true;

      expect(await app.purgeJob.run()).toMatchObject({ purged: 0, failed: 1 });
      expect(app.storage.files.size).toBe(1);
      expect(await app.collection('dataExports').countDocuments({ userId: oid(who.id) })).toBe(1);
      app.storage.failDeletes = false;

      expect(await app.purgeJob.run()).toMatchObject({ purged: 1, failed: 0 });
      expect(app.storage.files.size).toBe(0);
    });

    it('repeats the closure effects the closure itself missed (a hook that failed then is run at purge)', async () => {
      app.hook.failWith = new Error('hook down');
      const who = await closed('Hook falhou');
      app.hook.failWith = undefined;
      app.hook.calls.length = 0;

      await app.purgeJob.run();

      expect(app.hook.calls).toEqual([who.id]);
    });
  });

  describe('(f) a sign-in of the same account while it is purged', () => {
    it('is refused by every attempt, and no session survives the purge', async () => {
      const who = await closed('Sessao fantasma');

      const [purged, ...logins] = await Promise.all([
        app.purgeJob.purgeAccount(who.id),
        ...Array.from({ length: 5 }, () => app.signIn(who.email)),
      ]);

      expect(purged).toBe('purged');
      for (const login of logins) expect(login.status).toBe(401);
      expect(await app.collection('sessions').countDocuments({ userId: oid(who.id) })).toBe(0);
      // After the tombstone the old address is nobody's: still refused.
      expect((await app.signIn(who.email)).status).toBe(401);
      expect((await stored(who)).status).toBe('closed');
    });
  });

  describe('(h) a sign-up with the address of a closed account', () => {
    it('is refused while the account is closed and succeeds right after the purge', async () => {
      const who = await closed('Endereco preso');
      const register = () =>
        app.authService
          .register({
            email: who.email,
            name: 'Outra Pessoa',
            password: PASSWORD,
            acceptTerms: true,
          })
          .catch((error: unknown) => error);

      expect(await register()).toMatchObject({ code: 'EMAIL_ALREADY_REGISTERED' });
      await app.purgeJob.run();

      const created = await register();
      expect(created).toMatchObject({ user: { email: who.email } });
    });
  });

  describe('BR-010-15: the alert and the legal ceiling', () => {
    beforeEach(drain);

    it('raises an error log with a count at 25 days after closure and not a minute before, never with who', async () => {
      const who = await closed('Alerta Silencioso');
      const registry = app.get(PersonalDataRegistry);
      const stuck = vi.spyOn(registry, 'purge').mockRejectedValue(new Error('provider down'));
      const errors = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const closedAt = (await stored(who)).closedAt as Date;

      app.harness.clock.set(new Date(closedAt.getTime() + 25 * DAY - MINUTE));
      const early = await app.purgeJob.checkOverdue();
      const earlyLines = errors.mock.calls.map(([line]) => String(line));

      app.harness.clock.set(new Date(closedAt.getTime() + 25 * DAY));
      const due = await app.purgeJob.checkOverdue();
      const dueLines = errors.mock.calls.map(([line]) => String(line));

      expect(early).toBe(0);
      expect(earlyLines.filter((line) => line.includes('not purged'))).toEqual([]);
      expect(due).toBe(1);
      const alert = dueLines.find((line) => line.includes('not purged'));
      expect(alert).toBe(
        '1 closed account(s) not purged 25 days after closure; the legal limit is 30 days (BR-010-15)',
      );
      expect(dueLines.join('\n')).not.toContain(who.email);
      expect(dueLines.join('\n')).not.toContain(who.id);
      // The purge run itself fails for this account, but the alert did not depend on it running.
      expect(await app.purgeJob.run()).toMatchObject({ failed: 1, overdue: 1 });
      stuck.mockRestore();
      errors.mockRestore();
      await app.purgeJob.run(); // converges once the provider is back
      expect((await stored(who)).purgedAt).toBeDefined();
    });
  });

  describe('the tombstone address cannot be squatted (BR-010-15)', () => {
    beforeEach(drain);

    it('a placeholder planted under purged-<id>@removed.invalid does not fail the purge: a suffixed address is used', async () => {
      const who = await closed('Placeholder ocupado');
      await app.collection('users').insertOne({
        email: `purged-${who.id}@removed.invalid`,
        name: 'Squatter',
        status: 'active',
      });

      const outcome = await app.purgeJob.run();

      expect(outcome).toMatchObject({ purged: 1, failed: 0 });
      const tomb = await stored(who);
      expect(tomb.purgedAt).toBeDefined();
      expect(tomb.email).toMatch(new RegExp(`^purged-${who.id}-[0-9a-f]{16}@removed\\.invalid$`));
      expect(await app.scan(markersOf(who))).toEqual([]);
    });

    it('sign-up refuses the reserved domain (and nothing is created)', async () => {
      const refused = await app.authService
        .register({
          email: 'purged-64b7f00000000000000ffff1@removed.invalid',
          name: 'Squatter',
          password: PASSWORD,
          acceptTerms: true,
        })
        .catch((error: unknown) => error);

      expect(refused).toMatchObject({ code: 'VALIDATION_FAILED', context: { fields: ['email'] } });
      expect(
        await app
          .collection('users')
          .countDocuments({ email: 'purged-64b7f00000000000000ffff1@removed.invalid' }),
      ).toBe(0);
    });
  });

  describe('purge liveness: a bad head of the queue never stalls the others', () => {
    beforeEach(drain);

    it('more than a batch of permanently failing accounts do not keep a later account from being purged', async () => {
      const stuckCount = SMALL_PURGE_LIMITS.batchSize + 2; // more than one batch (7 > 5), within a run's budget
      const closedLongAgo = new Date(app.harness.clock.now().getTime() - 40 * DAY);
      const stuck = await app.collection('users').insertMany(
        Array.from({ length: stuckCount }, (_, n) => ({
          email: `stuck-${n}@example.test`,
          name: 'Presa',
          status: 'closed',
          closedAt: new Date(closedLongAgo.getTime() + n),
          providers: ['local'],
        })),
      );
      const stuckIds = new Set(Object.values(stuck.insertedIds).map((id) => id.toHexString()));
      const later = await closed('Conta posterior');
      const registry = app.get(PersonalDataRegistry);
      const real = registry.purge.bind(registry);
      const fault = vi
        .spyOn(registry, 'purge')
        .mockImplementation((userId: string) =>
          stuckIds.has(userId) ? Promise.reject(new Error('permanent fault')) : real(userId),
        );

      const outcome = await app.purgeJob.run();

      expect(outcome).toMatchObject({ purged: 1, failed: stuckCount });
      expect((await stored(later)).purgedAt).toBeDefined();
      expect(await app.scan(markersOf(later))).toEqual([]);
      // The stuck ones are untouched and stay candidates (and overdue): the alert watches them.
      expect(
        await app
          .collection('users')
          .countDocuments({ status: 'closed', purgedAt: { $exists: false } }),
      ).toBe(stuckCount);
      expect(await app.purgeJob.checkOverdue()).toBe(stuckCount);
      fault.mockRestore();
      expect(await app.purgeJob.run()).toMatchObject({ purged: stuckCount, failed: 0 });
    }, 60_000);
  });

  describe('closure hooks must have ended before the tombstone (BR-010-17)', () => {
    beforeEach(drain);

    it('a hook that keeps failing fails the purge: no tombstone, claim released, and the next run finishes once it works', async () => {
      const who = await closed('Hook teimoso');
      app.hook.failWith = new Error('links service down');
      app.hook.calls.length = 0;

      const failed = await app.purgeJob.run();

      expect(failed).toMatchObject({ purged: 0, failed: 1 });
      const midway = await stored(who);
      expect(midway.purgedAt).toBeUndefined();
      expect(midway.name).toBe(who.name); // nothing was erased
      expect(midway.purgeClaimToken).toBeUndefined();
      expect(await app.collection('favorites').countDocuments({ userId: oid(who.id) })).toBe(1);

      app.hook.failWith = undefined;
      app.harness.clock.advance(MINUTE);
      expect(await app.purgeJob.run()).toMatchObject({ purged: 1, failed: 0 });
      expect(app.hook.calls[app.hook.calls.length - 1]).toBe(who.id);
      expect(await app.scan(markersOf(who))).toEqual([]);
    });
  });

  describe('an export file is never orphaned (BR-010-11, BR-010-15)', () => {
    beforeEach(drain);

    it('a crashed worker A left its upload under the key; worker B fails the export; the key is kept and the cleanup deletes the file', async () => {
      const who = await seedAccount(app, label(), 'Worker caiu', '+55 11 98765-4321');
      await app.as(who).post('/api/privacy/exports').expect(202);
      const KEY = 'private/exports/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json';
      // Worker A claimed with this key, uploaded, and died: its lease ran out.
      await app.collection('dataExports').updateOne(
        { userId: oid(who.id) },
        {
          $set: {
            fileKey: KEY,
            claimToken: 'dead-worker',
            claimUntil: new Date(app.harness.clock.now().getTime() - MINUTE),
          },
        },
      );
      app.storage.files.set(KEY, Buffer.from('{"half":"written"}'));
      // Worker B takes the export over (the key is reused) and fails.
      vi.spyOn(app.get(PersonalDataRegistry), 'collect').mockRejectedValueOnce(new Error('boom'));

      expect(await app.exportJob.runBuild()).toMatchObject({ failed: 1 });

      const row = await app.collection('dataExports').findOne({ userId: oid(who.id) });
      expect(row).toMatchObject({
        status: 'failed',
        errorCode: 'EXPORT_BUILD_FAILED',
        fileKey: KEY,
      });
      expect(app.storage.files.has(KEY)).toBe(true); // still there: the key was NOT dropped
      expect(await app.exportJob.runExpiry()).toMatchObject({ cleaned: 1 });
      expect(app.storage.files.size).toBe(0);
      expect(
        (await app.collection('dataExports').findOne({ userId: oid(who.id) }))?.['fileKey'],
      ).toBeUndefined();
    });

    it('the purge waits out a worker still building: it fails for now, the worker deletes its own file, the next run finishes', async () => {
      const who = await seedAccount(app, label(), 'Worker lento', '+55 11 98765-4321');
      await app.as(who).post('/api/privacy/exports').expect(202);
      let purgeDuringBuild: unknown;
      app.storage.afterStore = async () => {
        app.storage.afterStore = undefined;
        await closeAccount(who); // the closure cancels the export...
        purgeDuringBuild = await app.purgeJob.purgeAccount(who.id).catch((error: unknown) => error);
      };

      const built = await app.exportJob.runBuild();

      // ...the purge met the live lease and did NOT delete the row under the worker...
      expect(purgeDuringBuild).toMatchObject({ name: 'ExportBuildInProgressError' });
      expect((await stored(who)).purgedAt).toBeUndefined();
      // ...the worker's ready-update matched nothing and it deleted the file it had just written.
      expect(built).toMatchObject({ ready: 0, discarded: 1 });
      expect(app.storage.files.size).toBe(0);

      expect(await app.purgeJob.purgeAccount(who.id)).toBe('purged');
      expect(await app.collection('dataExports').countDocuments({ userId: oid(who.id) })).toBe(0);
      expect(app.storage.files.size).toBe(0);
    });

    it('if the row is already gone when the worker finishes, it still deletes its own file', async () => {
      const who = await seedAccount(app, label(), 'Linha sumiu', '+55 11 98765-4321');
      await app.as(who).post('/api/privacy/exports').expect(202);
      app.storage.afterStore = async () => {
        app.storage.afterStore = undefined;
        await app.collection('dataExports').deleteMany({ userId: oid(who.id) });
      };

      expect(await app.exportJob.runBuild()).toMatchObject({ ready: 0, discarded: 1 });

      expect(app.storage.files.size).toBe(0);
    });
  });

  describe('BR-010-08, BR-010-15: the old per-person plan values still stored', () => {
    it('are exported as legacyBilling, and the purge removes the status and both Stripe ids, not the role', async () => {
      await drain();
      const who = await seedAccount(app, label(), 'Caio Legado Unico', '+55 31 98888-7777');
      const legacy = {
        role: 'premium',
        subscriptionStatus: 'active',
        stripeCustomerId: 'cus_ficticio_legado',
        stripeSubscriptionId: 'sub_ficticio_legado',
      };
      await app.collection('users').updateOne({ _id: oid(who.id) }, { $set: legacy });

      const view = await app.as(who).get('/api/privacy/my-data').expect(200);
      expect(JSON.stringify(view.body)).toContain(JSON.stringify(legacy));

      await closeAccount(who);
      app.harness.clock.advance(30 * DAY);
      await app.purgeJob.run();

      const tomb = await app.collection('users').findOne({ _id: oid(who.id) });
      expect(tomb).toMatchObject({ purgedAt: expect.any(Date) as unknown, role: 'premium' });
      for (const field of ['subscriptionStatus', 'stripeCustomerId', 'stripeSubscriptionId']) {
        expect(tomb, field).not.toHaveProperty(field);
      }
      app.harness.clock.advance(MINUTE);
    });
  });
});
