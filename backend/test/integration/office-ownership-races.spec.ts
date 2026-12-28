// SPEC-011 BR-011-39, BR-011-40, BR-002-21, SPEC-010 BR-010-13, SPEC-009 BR-009-22, ADR-006 (TS-02):
// accepting the ownership of an office, asking for it, and closing accounts, when something else
// happens at the same moment, on a real MongoDB with live sessions. Each pair runs in both orders with
// its two transactions OVERLAPPING: the first holds, everything written, until the database has turned
// the second away. The answers one at a time are in office-ownership-api.spec.ts and
// office-closures.spec.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type ClientSession, type Connection, Types } from 'mongoose';
import { AccessContextFactory } from '../../src/access/access-context.js';
import { AdminAccountsModule } from '../../src/admin-accounts/admin-accounts.module.js';
import { OfficesClosureHook } from '../../src/offices/offices-closure-hook.js';
import { OfficesService } from '../../src/offices/offices.service.js';
import { PrivacyRightsModule } from '../../src/privacy/rights/privacy-rights.module.js';
import { UsersService } from '../../src/users/users.service.js';
import {
  type Answer,
  answerOf,
  PASSWORD,
  type TestAccount,
} from '../isolation/support/isolation-app.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { nextOrigin } from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';

const refused = (status: number, code: string) => ({ status, body: { code, context: {} } });
const DONE = { status: 204, body: {} };
const CLOSED = { status: 200, body: { closed: true } };
const FORBIDDEN = refused(403, 'FORBIDDEN');
const NO_LONGER_VALID = refused(404, 'OFFICE_HANDOVER_REQUEST_NOT_FOUND');
const HOLDER_WAITS = refused(409, 'ACCOUNT_OWNS_OFFICE_WITH_MEMBERS');
const ADMIN_WAITS = refused(409, 'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER');
const OWNER_ONLY = refused(403, 'OFFICE_OWNER_REQUIRED');
const oid = (id: string) => new Types.ObjectId(id);

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

describe('SPEC-011: the ownership of an office and closures at the same moment', () => {
  const db = useTestDatabase();
  let app: OfficesApp;
  let connection: Connection;
  let users: UsersService;
  let counter = 0;
  let admin: TestAccount;
  /** A new office for each test: Ana owns it and has asked Bia; Caio is a member too. */
  let ana: TestAccount;
  let bia: TestAccount;
  let caio: TestAccount;
  let officeId: string;
  let ids: Record<'ana' | 'bia' | 'caio', string>;

  const account = (): Promise<TestAccount> => app.signUp(`p${(counter += 1)}`);
  const post = (who: TestAccount, path: string, body: object = {}) =>
    answerOf(app.as(who).post(path).send(body));
  const accept = () => post(bia, '/api/office/owner-request/accept');
  const cancel = () => answerOf(app.as(ana).delete('/api/office/owner-request'));
  const ask = (memberId: string) => post(ana, '/api/office/owner-request', { memberId });
  const remove = (id: string) => answerOf(app.as(ana).delete(`/api/office/members/${id}`));
  const leave = (who: TestAccount) => post(who, '/api/office/leave');
  const close = (who: TestAccount) =>
    answerOf(
      app
        .as(who)
        .post('/api/privacy/delete-account')
        .set('X-Forwarded-For', nextOrigin())
        .send({ password: PASSWORD, confirm: true }),
    );
  const deactivate = (who: TestAccount) =>
    post(admin, `/api/admin/accounts/${who.id}/deactivate`, { reason: 'Motivo ficticio' });
  const closeByAdmin = (who: TestAccount) =>
    post(admin, `/api/admin/accounts/${who.id}/close`, {
      reason: 'Pedido por e-mail ficticio',
      confirmEmail: who.email,
    });
  const statusOf = async (who: TestAccount) =>
    (await connection.collection('users').findOne({ _id: oid(who.id) }))?.['status'] as string;
  const officeRow = () => connection.collection('offices').findOne({ _id: oid(officeId) });
  /** The current members: membership id and role. */
  const team = async () =>
    (
      await app.offices.memberships
        .find({ ownerId: oid(officeId), status: 'active' })
        .sort({ _id: 1 })
        .toArray()
    ).map((row) => [row['_id'].toHexString(), row['role']]);

  /** BR-011-39: never two owners, and never none while somebody is there. Nobody left is no office (Q3). */
  const expectOneOwner = async () => {
    const members = await team();
    const owners = members.filter(([, role]) => role === 'owner');
    expect(owners).toHaveLength(members.length === 0 ? 0 : 1);
  };

  /**
   * `first` commits first (or is refused first), and `second` runs against it: `first` holds at the end
   * of its transaction until the database has made `second` start again.
   */
  async function overlapping<A, B>(
    first: () => Promise<A>,
    second: () => Promise<B>,
  ): Promise<[A, B]> {
    const real = connection.transaction.bind(connection);
    const [written, turnedAway] = [gate(), gate()];
    let begun = 0;
    let attempts = 0;
    const spy = vi.spyOn(connection, 'transaction').mockImplementation((work, options) => {
      begun += 1;
      if (begun === 1) {
        const held = async (session: ClientSession) => {
          try {
            return await work(session);
          } finally {
            written.open();
            await turnedAway.opened;
          }
        };
        return real(held, options);
      }
      if (begun > 2) return real(work, options); // what follows a commit
      const counted = (session: ClientSession) => {
        attempts += 1;
        if (attempts > 1) turnedAway.open();
        return work(session);
      };
      return real(counted, options);
    });
    const one = first();
    await written.opened;
    const two = second().finally(turnedAway.open);
    const answers = await Promise.all([one, two]);
    spy.mockRestore();
    expect(attempts).toBeGreaterThan(1); // they did meet
    return answers;
  }

  beforeAll(async () => {
    app = await createOfficesApp(db, { R2_PRIVATE_BUCKET: 'test-private-bucket' }, [
      PrivacyRightsModule,
      AdminAccountsModule,
    ]);
    connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
    users = app.harness.moduleRef.get(UsersService, { strict: false });
    admin = await account();
    await app.makeAdmin(admin);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    [ana, bia, caio] = [await account(), await account(), await account()];
    officeId = await app.offices.create('Azul Assessoria', ana);
    ids = {
      ana: (await app.offices.store.activeMembershipOf(ana.id))?.id ?? '',
      bia: (await app.offices.join(officeId, bia)).id,
      caio: (await app.offices.join(officeId, caio)).id,
    };
    app.sources.plans = {
      [officeId]: { advisorPlanActive: true, readOnly: false, entitlements: ['advisor'] },
    };
    expect(await ask(ids.bia)).toMatchObject({ status: 200 });
    app.harness.mailbox.ownershipRequests.length = 0;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await expectOneOwner();
  });

  const biaOwns = () => [
    [ids.ana, 'member'],
    [ids.bia, 'owner'],
    [ids.caio, 'member'],
  ];
  const anaOwns = () => [
    [ids.ana, 'owner'],
    [ids.bia, 'member'],
    [ids.caio, 'member'],
  ];
  const without = (rows: string[][], id: string) => rows.filter(([member]) => member !== id);

  describe('accepting, against the one who accepts', () => {
    it('leaving: the owner cannot leave; whoever left accepts nothing', async () => {
      expect(await overlapping(accept, () => leave(bia))).toEqual([
        DONE,
        refused(409, 'OFFICE_HANDOVER_REQUIRED'),
      ]);
      expect(await team()).toEqual(biaOwns());
    });

    it('having left first', async () => {
      expect(await overlapping(() => leave(bia), accept)).toEqual([DONE, FORBIDDEN]);
      expect(await team()).toEqual(without(anaOwns(), ids.bia));
      expect(await officeRow()).not.toHaveProperty('ownerRequest');
    });

    it('being removed: the former owner removes nobody', async () => {
      expect(await overlapping(accept, () => remove(ids.bia))).toEqual([DONE, OWNER_ONLY]);
      expect(await team()).toEqual(biaOwns());
    });

    it('having been removed first', async () => {
      expect(await overlapping(() => remove(ids.bia), accept)).toEqual([DONE, FORBIDDEN]);
      expect(await team()).toEqual(without(anaOwns(), ids.bia));
    });

    it('being deactivated: the office has an owner, who is deactivated', async () => {
      const [accepted, deactivated] = await overlapping(accept, () => deactivate(bia));
      expect([accepted, deactivated.status]).toEqual([DONE, 200]);
      expect(await team()).toEqual(biaOwns());
    });

    it('having been deactivated first', async () => {
      const [deactivated, accepted] = await overlapping(() => deactivate(bia), accept);
      expect([deactivated.status, accepted]).toEqual([200, FORBIDDEN]);
      expect(await team()).toEqual(anaOwns());
      expect(await officeRow()).toMatchObject({ ownerChanges: [] });
    });

    it('closing the account: refused, because they own the office now', async () => {
      expect(await overlapping(accept, () => close(bia))).toEqual([DONE, HOLDER_WAITS]);
      expect(await team()).toEqual(biaOwns());
      expect(await statusOf(bia)).toBe('active');
      await app.as(bia).get('/api/office').expect(200);
    });

    it('having closed the account first, also before the hook has ended the membership', async () => {
      const hook = app.harness.moduleRef.get(OfficesClosureHook, { strict: false });
      const real = hook.onAccountClosed.bind(hook);
      const answered = gate();
      // Read here and asserted below: the closure catches what a hook throws.
      const beforeHook: unknown[] = [];
      vi.spyOn(hook, 'onAccountClosed').mockImplementation(async (userId) => {
        await answered.opened;
        beforeHook.push(await team());
        await real(userId);
      });

      expect(
        await overlapping(
          () => close(bia),
          () => accept().finally(answered.open),
        ),
      ).toEqual([CLOSED, NO_LONGER_VALID]);

      // The account was closed and its row still active: the request was over all the same.
      expect(beforeHook).toEqual([anaOwns()]);
      expect(await team()).toEqual(without(anaOwns(), ids.bia));
      expect(await officeRow()).not.toHaveProperty('ownerRequest');
    });

    it('BR-002-21: being made an admin in the middle: accepting starts again and is refused', async () => {
      const real = users.recordRelationshipChange.bind(users);
      const marker = vi
        .spyOn(users, 'recordRelationshipChange')
        .mockImplementationOnce(async (...args) => {
          // The transaction has its snapshot and the office's turn; the grant commits now.
          expect(await users.setAdminCapability(bia.id, true)).toBe(true);
          return real(...args);
        });

      expect(await accept()).toEqual(FORBIDDEN);

      expect(marker).toHaveBeenCalledTimes(2);
      expect(await team()).toEqual(anaOwns());
    });

    it('BR-002-21: a grant that starts while the acceptance is open waits for it, and then finds the owner', async () => {
      const change = app.offices.repository;
      const real = change.recordOwnerChangeAcrossOwners.bind(change);
      let granted: Promise<boolean> | undefined;
      let grantDone = false;
      vi.spyOn(change, 'recordOwnerChangeAcrossOwners').mockImplementation(async (...args) => {
        await real(...args);
        granted ??= users.setAdminCapability(bia.id, true).then((matched) => {
          grantDone = true;
          return matched;
        });
        // Blocked by this transaction's write on the account.
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(grantDone).toBe(false);
      });

      expect(await accept()).toEqual(DONE);

      // Today's grant reads the relationships again after its write and undoes itself (grant-admin.ts).
      expect(await granted).toBe(true);
      expect(await app.offices.store.activeMembershipOf(bia.id)).toMatchObject({ role: 'owner' });
    });

    it('twice at once: one change, recorded once', async () => {
      expect(await overlapping(accept, accept)).toEqual([DONE, NO_LONGER_VALID]);
      expect(await team()).toEqual(biaOwns());
      expect((await officeRow())?.['ownerChanges']).toHaveLength(1);
    });
  });

  describe('accepting, against the owner', () => {
    it('cancelling: the former owner cancels nothing', async () => {
      expect(await overlapping(accept, cancel)).toEqual([DONE, OWNER_ONLY]);
      expect(await team()).toEqual(biaOwns());
    });

    it('having cancelled first', async () => {
      expect(await overlapping(cancel, accept)).toEqual([DONE, NO_LONGER_VALID]);
      expect(await team()).toEqual(anaOwns());
    });

    it('asking somebody else: the former owner asks nobody', async () => {
      expect(await overlapping(accept, () => ask(ids.caio))).toEqual([DONE, OWNER_ONLY]);
      expect(await team()).toEqual(biaOwns());
      expect(app.harness.mailbox.ownershipRequests).toEqual([]);
    });

    it('having asked somebody else first: one request at a time, so this one still stands', async () => {
      expect(await overlapping(() => ask(ids.caio), accept)).toEqual([
        refused(409, 'OFFICE_HANDOVER_REQUEST_OPEN'),
        DONE,
      ]);
      expect(await team()).toEqual(biaOwns());
    });

    it('having cancelled and asked somebody else: the first one accepts nothing', async () => {
      await cancel();
      const [asked, accepted] = await overlapping(() => ask(ids.caio), accept);
      expect([asked.status, accepted]).toEqual([200, NO_LONGER_VALID]);
      expect(await officeRow()).toMatchObject({ ownerRequest: { to: oid(ids.caio) } });
    });

    it('closing the account: allowed, because they are a plain member by then', async () => {
      expect(await overlapping(accept, () => close(ana))).toEqual([DONE, CLOSED]);
      expect(await team()).toEqual(without(biaOwns(), ids.ana));
    });

    it('having asked to close the account first: refused, and the colleague takes the office over', async () => {
      expect(await overlapping(() => close(ana), accept)).toEqual([HOLDER_WAITS, DONE]);
      expect(await statusOf(ana)).toBe('active');
      expect(await team()).toEqual(biaOwns());
    });

    it('BR-009-22: an admin closing the deactivated owner after it', async () => {
      await deactivate(ana);
      const [accepted, closed] = await overlapping(accept, () => closeByAdmin(ana));
      expect([accepted, closed.status]).toEqual([DONE, 200]);
      expect(await team()).toEqual(without(biaOwns(), ids.ana));
    });

    it('BR-009-22: an admin closing the deactivated owner before it is refused', async () => {
      await deactivate(ana);
      expect(await overlapping(() => closeByAdmin(ana), accept)).toEqual([ADMIN_WAITS, DONE]);
      expect(await statusOf(ana)).toBe('deactivated');
      expect(await team()).toEqual(biaOwns());
    });
  });

  describe('two requests at once', () => {
    it('one is made, to one colleague, with one e-mail', async () => {
      await cancel();
      await app.offices.memberships.updateMany({}, { $unset: { ownerRequestEmailAt: 1 } });

      const [one, two] = await overlapping(
        () => ask(ids.bia),
        () => ask(ids.caio),
      );

      expect(one.status).toBe(200);
      expect(two).toEqual(refused(409, 'OFFICE_HANDOVER_REQUEST_OPEN'));
      expect(app.harness.mailbox.ownershipRequests.map(({ email }) => email)).toEqual([bia.email]);
    });

    it('nor to the same one', async () => {
      await cancel();
      await app.offices.memberships.updateMany({}, { $unset: { ownerRequestEmailAt: 1 } });

      const answers = await Promise.all([ask(ids.bia), ask(ids.bia), ask(ids.bia)]);

      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
      expect(app.harness.mailbox.ownershipRequests).toHaveLength(1);
    });
  });

  describe('closing the account of the owner, against the last colleague going', () => {
    beforeEach(async () => {
      await remove(ids.caio);
    });
    const alone = () => [[ids.ana, 'owner']];
    /** The owner's own request, past its authentication before the account was deactivated. */
    const removeWithOldContext = async (): Promise<() => Promise<Answer | string>> => {
      const contexts = app.harness.moduleRef.get(AccessContextFactory, { strict: false });
      const ctx = await contexts.forAccount({ userId: ana.id, isAdmin: false });
      const offices = app.harness.moduleRef.get(OfficesService, { strict: false });
      return () => offices.removeMember(ctx, ids.bia).then(() => 'removed');
    };
    it('removed first: the owner is alone by then and closes', async () => {
      expect(
        await overlapping(
          () => remove(ids.bia),
          () => close(ana),
        ),
      ).toEqual([DONE, CLOSED]);
      expect(await team()).toEqual([]);
    });

    it('refused first: the removal goes on, and closing works after it', async () => {
      expect(
        await overlapping(
          () => close(ana),
          () => remove(ids.bia),
        ),
      ).toEqual([HOLDER_WAITS, DONE]);
      expect(await team()).toEqual(alone());
      expect(await close(ana)).toEqual(CLOSED);
      expect(await team()).toEqual([]);
    });

    it('BR-009-22: an admin, after the removal', async () => {
      const removing = await removeWithOldContext();
      await deactivate(ana);
      const [removed, closed] = await overlapping(removing, () => closeByAdmin(ana));
      expect([removed, closed.status]).toEqual(['removed', 200]);
      expect(await team()).toEqual([]);
    });

    it('BR-009-22: an admin who was refused before the removal', async () => {
      const removing = await removeWithOldContext();
      await deactivate(ana);
      expect(await overlapping(() => closeByAdmin(ana), removing)).toEqual([
        ADMIN_WAITS,
        'removed',
      ]);
      expect(await team()).toEqual(alone());
    });

    it('both accounts closing at once: the owner is refused only when they were first', async () => {
      expect(
        await overlapping(
          () => close(ana),
          () => close(bia),
        ),
      ).toEqual([HOLDER_WAITS, CLOSED]);
      expect(await team()).toEqual(alone());
    });

    it('both accounts closing at once, the colleague first', async () => {
      expect(
        await overlapping(
          () => close(bia),
          () => close(ana),
        ),
      ).toEqual([CLOSED, CLOSED]);
      expect(await team()).toEqual([]);
    });
  });

  it('everything at once, over and over: one owner, whatever came first', async () => {
    for (let round = 0; round < 6; round += 1) {
      const answers = await Promise.all([
        accept(),
        cancel(),
        close(ana),
        leave(bia),
        remove(ids.caio),
        close(caio),
      ]);
      for (const { status } of answers) expect(status).toBeLessThan(500);
      await expectOneOwner();

      [ana, bia, caio] = [await account(), await account(), await account()];
      officeId = await app.offices.create('Azul Assessoria', ana);
      ids = {
        ana: (await app.offices.store.activeMembershipOf(ana.id))?.id ?? '',
        bia: (await app.offices.join(officeId, bia)).id,
        caio: (await app.offices.join(officeId, caio)).id,
      };
      await ask(ids.bia);
    }
  });
});
