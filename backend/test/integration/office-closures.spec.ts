// SPEC-011 BR-011-39, BR-011-40, SPEC-010 BR-010-13, BR-010-14, BR-010-16, SPEC-009 BR-009-22: closing
// the account of somebody who is in an office, by its holder and by an admin, through the real API
// with the REAL membership source: when it is refused, that a refusal leaves everything as it was, and
// what the offices hook does afterwards. The same at the same moment: office-ownership-races.spec.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import { AdminAccountsModule } from '../../src/admin-accounts/admin-accounts.module.js';
import { AccountClosureHookRegistry } from '../../src/privacy/registry/account-closure-hook-registry.js';
import { AccountPurgeJob } from '../../src/privacy/rights/account-purge.job.js';
import { AccountClosureService } from '../../src/privacy/rights/account-closure.service.js';
import { PrivacyRightsModule } from '../../src/privacy/rights/privacy-rights.module.js';
import { answerOf, PASSWORD, type TestAccount } from '../isolation/support/isolation-app.js';
import { MINUTE } from '../fakes/fake-clock.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { nextOrigin, RecordingClosureHook } from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';

const JAN = new Date('2099-01-10T12:00:00.000Z');
const refused = (status: number, code: string) => ({ status, body: { code, context: {} } });
const HOLDER_WAITS = refused(409, 'ACCOUNT_OWNS_OFFICE_WITH_MEMBERS');
const ADMIN_WAITS = refused(409, 'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER');
const CLOSED = { status: 200, body: { closed: true } };
const oid = (id: string) => new Types.ObjectId(id);

describe('SPEC-011: closing the account of a member of an office', () => {
  const db = useTestDatabase();
  let app: OfficesApp;
  let connection: Connection;
  const hook = new RecordingClosureHook();
  let counter = 0;
  let admin: TestAccount;
  /** A new office for each test: Ana owns it, Bia and Caio are members. */
  let ana: TestAccount;
  let bia: TestAccount;
  let caio: TestAccount;
  let officeId: string;
  let ids: Record<'ana' | 'bia' | 'caio', string>;

  const account = (name?: string): Promise<TestAccount> => app.signUp(`e${(counter += 1)}`, name);
  const userOf = (who: TestAccount) => connection.collection('users').findOne({ _id: oid(who.id) });
  const setStatus = (who: TestAccount, status: string) =>
    connection.collection('users').updateOne({ _id: oid(who.id) }, { $set: { status } });
  const officeRow = () => connection.collection('offices').findOne({ _id: oid(officeId) });
  const rowOf = (id: string) => app.offices.memberships.findOne({ _id: oid(id) });
  const everythingOf = async (who: TestAccount) => ({
    user: await userOf(who),
    office: await officeRow(),
    members: await app.offices.memberships
      .find({ ownerId: oid(officeId) })
      .sort({ _id: 1 })
      .toArray(),
    sessions: await connection
      .collection('sessions')
      .find({ userId: oid(who.id) })
      .toArray(),
    history: await connection
      .collection('accountStatusEvents')
      .find({ userId: oid(who.id) })
      .toArray(),
    reasons: await connection
      .collection('accountStatusReasons')
      .find({ userId: oid(who.id) })
      .toArray(),
  });

  const close = (who: TestAccount) =>
    answerOf(
      app
        .as(who)
        .post('/api/privacy/delete-account')
        .set('X-Forwarded-For', nextOrigin())
        .send({ password: PASSWORD, confirm: true }),
    );
  const closeByAdmin = (who: TestAccount) =>
    answerOf(
      app
        .as(admin)
        .post(`/api/admin/accounts/${who.id}/close`)
        .send({ reason: 'Pedido por e-mail ficticio', confirmEmail: who.email }),
    );
  const deactivate = (who: TestAccount) =>
    app
      .as(admin)
      .post(`/api/admin/accounts/${who.id}/deactivate`)
      .send({ reason: 'Motivo ficticio' })
      .expect(200);
  const ask = (who: TestAccount, memberId: string) =>
    answerOf(app.as(who).post('/api/office/owner-request').send({ memberId }));
  const accept = (who: TestAccount) =>
    answerOf(app.as(who).post('/api/office/owner-request/accept'));

  beforeAll(async () => {
    app = await createOfficesApp(db, { R2_PRIVATE_BUCKET: 'test-private-bucket' }, [
      PrivacyRightsModule,
      AdminAccountsModule,
    ]);
    connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
    app.harness.moduleRef.get(AccountClosureHookRegistry, { strict: false }).register(hook);
    admin = await account('Admin Ficticio');
    await app.makeAdmin(admin);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    [ana, bia, caio] = [
      await account('Ana Titular'),
      await account('Bia Colega'),
      await account('Caio Colega'),
    ];
    officeId = await app.offices.create('Azul Assessoria', ana, JAN);
    ids = {
      ana: (await app.offices.store.activeMembershipOf(ana.id))?.id ?? '',
      bia: (await app.offices.join(officeId, bia, { at: JAN })).id,
      caio: (await app.offices.join(officeId, caio, { at: JAN })).id,
    };
    app.sources.plans = {
      [officeId]: { advisorPlanActive: true, readOnly: false, entitlements: ['advisor'] },
    };
    hook.calls.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('by its holder (BR-010-13, BR-011-40)', () => {
    it('the owner is refused while a colleague is there, and nothing at all changes', async () => {
      await ask(ana, ids.bia);
      const before = await everythingOf(ana);

      expect(await close(ana)).toEqual(HOLDER_WAITS);

      expect(await everythingOf(ana)).toEqual(before);
      expect(hook.calls).toEqual([]);
      await app.as(ana).get('/api/auth/me').expect(200);
      expect(await accept(bia)).toMatchObject({ status: 204 });
    });

    it('also when the colleagues are all deactivated; not once they are removed', async () => {
      await setStatus(bia, 'deactivated');
      await setStatus(caio, 'deactivated');
      expect(await close(ana)).toEqual(HOLDER_WAITS);

      for (const id of [ids.bia, ids.caio]) {
        await app.as(ana).delete(`/api/office/members/${id}`).expect(204);
      }

      expect(await close(ana)).toEqual(CLOSED);
      expect(await userOf(ana)).toMatchObject({ status: 'closed' });
      expect(await rowOf(ids.ana)).toMatchObject({ status: 'ended' });
    });

    it('once a colleague accepted the ownership, the former owner closes, and the office has its owner', async () => {
      await ask(ana, ids.bia);
      await accept(bia);

      expect(await close(ana)).toEqual(CLOSED);

      expect(await rowOf(ids.ana)).toMatchObject({ status: 'ended', role: 'member' });
      expect(await rowOf(ids.bia)).toMatchObject({ status: 'active', role: 'owner' });
      expect(await close(bia)).toEqual(HOLDER_WAITS);
    });

    it('a colleague whose account is closed does not hold the owner back, before their row ends', async () => {
      await setStatus(bia, 'closed');
      await setStatus(caio, 'closed');

      expect(await close(ana)).toEqual(CLOSED);
    });

    it('a plain member, the only member, and an account with no office are never refused', async () => {
      expect(await close(bia)).toEqual(CLOSED);
      const alone = await account();
      const theirs = await app.offices.create('Verde Assessoria', alone);
      expect(await close(alone)).toEqual(CLOSED);
      expect(await close(await account())).toEqual(CLOSED);

      expect(await rowOf(ids.bia)).toMatchObject({ status: 'ended', role: 'member' });
      expect(await rowOf(ids.ana)).toMatchObject({ status: 'active', role: 'owner' });
      // BR-010-16, Q3: the office stays, with nobody in it.
      expect(await connection.collection('offices').countDocuments({ _id: oid(theirs) })).toBe(1);
      expect(hook.calls).toHaveLength(3);
    });
  });

  describe('by an admin, of a deactivated account (BR-009-22, Q22)', () => {
    it('the owner is refused while the account of a colleague is active, and nothing at all changes', async () => {
      await setStatus(caio, 'deactivated');
      await deactivate(ana);
      const before = await everythingOf(ana);

      expect(await closeByAdmin(ana)).toEqual(ADMIN_WAITS);

      expect(await everythingOf(ana)).toEqual(before);
      expect(before.history).toHaveLength(1); // the deactivation
      expect(hook.calls).toEqual([]);
    });

    it('goes on when every colleague is deactivated or closed: the office has members and no owner', async () => {
      await setStatus(bia, 'deactivated');
      await setStatus(caio, 'closed');
      await deactivate(ana);

      expect(await closeByAdmin(ana)).toMatchObject({ status: 200, body: { status: 'closed' } });

      expect(await rowOf(ids.ana)).toMatchObject({ status: 'ended', role: 'owner' });
      expect(await rowOf(ids.bia)).toMatchObject({ status: 'active', role: 'member' });
    });

    it('goes on once the ownership is passed, and for a plain member, the only member and nobody', async () => {
      await ask(ana, ids.bia);
      await deactivate(ana); // the request stays: the colleague can still take the office over
      await accept(bia);
      const [alone, nobody] = [await account(), await account()];
      await app.offices.create('Verde Assessoria', alone);

      for (const who of [ana, caio, alone, nobody]) {
        if (who !== ana) await deactivate(who);
        expect(await closeByAdmin(who)).toMatchObject({ status: 200 });
      }

      expect(await rowOf(ids.bia)).toMatchObject({ status: 'active', role: 'owner' });
    });
  });

  describe('the offices closure hook (BR-010-14)', () => {
    it('ends the membership at the Clock, by nobody, and keeps the row, its account and its code', async () => {
      const before = await rowOf(ids.bia);
      const at = app.harness.clock.now();

      await close(bia);

      const after = await rowOf(ids.bia);
      expect(after).toEqual({
        ...before,
        status: 'ended',
        periods: [{ joinedAt: JAN, endedAt: at, endedHow: 'account_closed' }],
        updatedAt: after?.['updatedAt'],
      });
    });

    it.each([
      ['the colleague it was made to', () => bia],
      ['the owner who made it, once the colleagues are closed', () => ana],
    ])('drops the open request of %s', async (_label, who) => {
      await ask(ana, ids.bia);
      if (who() === ana) for (const other of [bia, caio]) await setStatus(other, 'closed');

      expect(await close(who())).toEqual(CLOSED);

      expect(await officeRow()).not.toHaveProperty('ownerRequest');
    });

    it('leaves a request between two others alone', async () => {
      await ask(ana, ids.bia);

      await close(caio);

      expect(await accept(bia)).toMatchObject({ status: 204 });
    });

    it('while it has not run, the request of a closed account is as if there were none', async () => {
      await ask(ana, ids.bia);
      await setStatus(bia, 'closed');

      const { body } = await app.as(ana).get('/api/office').expect(200);
      expect(body).toMatchObject({ ownerRequest: null });
      expect(await ask(ana, ids.caio)).toMatchObject({ status: 200 });
    });

    it('a failure undoes no closure, and the purge repeats it; repeated again, it changes nothing', async () => {
      await ask(ana, ids.bia);
      const store = app.offices.store;
      vi.spyOn(store, 'endOfClosedAccount').mockRejectedValueOnce(new Error('down'));
      expect(await close(bia)).toEqual(CLOSED);
      expect(await rowOf(ids.bia)).toMatchObject({ status: 'active' });
      expect(await officeRow()).toHaveProperty('ownerRequest'); // one transaction: nothing of it stayed

      app.harness.clock.advance(MINUTE);
      const at = app.harness.clock.now();
      const effects = app.harness.moduleRef.get(AccountClosureService, { strict: false });
      expect(await effects.applyClosureEffects(bia.id)).toEqual({
        failedSteps: [],
        failedHooks: [],
      });
      const once = await everythingOf(bia);
      app.harness.clock.advance(MINUTE);
      await effects.applyClosureEffects(bia.id);

      expect(await everythingOf(bia)).toEqual(once);
      expect(once.office).not.toHaveProperty('ownerRequest');
      expect((await rowOf(ids.bia))?.['periods']).toEqual([
        { joinedAt: JAN, endedAt: at, endedHow: 'account_closed' },
      ]);
    });

    it('the purge asks no guard, and erases a closed owner whatever the colleagues are by then', async () => {
      await setStatus(bia, 'deactivated');
      await setStatus(caio, 'deactivated');
      await deactivate(ana);
      await closeByAdmin(ana);
      await setStatus(bia, 'active');

      await app.harness.moduleRef.get(AccountPurgeJob, { strict: false }).run();

      expect(await userOf(ana)).toHaveProperty('purgedAt');
      expect(await rowOf(ids.ana)).toMatchObject({ status: 'ended', userId: null });
    });
  });
});
