// SPEC-011 BR-011-43, BR-011-39, BR-002-21, SPEC-010 BR-010-13, SPEC-009 BR-009-22, ADR-006 (TS-02): the
// operator's command and something else at the same moment, on a real MongoDB, from two processes: the
// API and the script, each with its own connection. Each pair runs in both orders with its two
// transactions OVERLAPPING: the first holds, everything written, until the database has turned the second
// away. One at a time: pass-ownership.spec.ts. Names are invented (TS-27).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type ClientSession, type Connection, Types } from 'mongoose';
import { AdminAccountsModule } from '../../src/admin-accounts/admin-accounts.module.js';
import { OfficesRepository } from '../../src/offices/offices.repository.js';
import { PrivacyRightsModule } from '../../src/privacy/rights/privacy-rights.module.js';
import { UsersService } from '../../src/users/users.service.js';
import { FakePaymentGateway } from '../fakes/fake-payment-gateway.js';
import { answerOf, PASSWORD, type TestAccount } from '../isolation/support/isolation-app.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { createPassOwnershipApp, type PassOwnershipApp } from '../support/pass-ownership-app.js';
import { nextOrigin } from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';

const oid = (id: string) => new Types.ObjectId(id);
const DONE = { status: 204, body: {} };
const CLOSED = { status: 200, body: { closed: true } };
const refused = (status: number, code: string) => ({ status, body: { code, context: {} } });
const NO_LONGER_VALID = refused(404, 'OFFICE_HANDOVER_REQUEST_NOT_FOUND');
const PASSED = 'passed';
const ALREADY = 'already the owner';

function gate(): { opened: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

describe('BR-011-43: the operator’s command and something else at the same moment', () => {
  const db = useTestDatabase();
  let app: OfficesApp;
  let script: PassOwnershipApp;
  let connection: Connection;
  let counter = 0;
  let admin: TestAccount;
  /** A new office for each test: Ana owns it, has asked Bia, and Caio is a member too. */
  let ana: TestAccount;
  let bia: TestAccount;
  let caio: TestAccount;
  let officeId: string;
  let ids: Record<'ana' | 'bia' | 'caio', string>;

  const account = (): Promise<TestAccount> => app.signUp(`p${(counter += 1)}`);
  const post = (who: TestAccount, path: string, body: object = {}) =>
    answerOf(app.as(who).post(path).send(body));
  const accept = () => post(bia, '/api/office/owner-request/accept');
  const leave = (who: TestAccount) => post(who, '/api/office/leave');
  const deactivate = (who: TestAccount) =>
    post(admin, `/api/admin/accounts/${who.id}/deactivate`, { reason: 'Motivo ficticio' });
  const closeByAdmin = (who: TestAccount) =>
    post(admin, `/api/admin/accounts/${who.id}/close`, {
      reason: 'Pedido por e-mail ficticio',
      confirmEmail: who.email,
    });
  const close = (who: TestAccount) =>
    answerOf(
      app
        .as(who)
        .post('/api/privacy/delete-account')
        .set('X-Forwarded-For', nextOrigin())
        .send({ password: PASSWORD, confirm: true }),
    );
  const officeRow = () => connection.collection('offices').findOne({ _id: oid(officeId) });
  const changes = async () => ((await officeRow())?.['ownerChanges'] as unknown[]).length;
  const team = async () =>
    (
      await app.offices.memberships
        .find({ ownerId: oid(officeId), status: 'active' })
        .sort({ _id: 1 })
        .toArray()
    ).map((row) => [row['_id'].toHexString(), row['role']]);
  const codeFor = async (who: TestAccount): Promise<string> =>
    /--confirm (\w+)/.exec((await script.run({ email: who.email })).text)?.[1] ?? '';
  /** The command with a code taken now: what it did, or the refusal. */
  const command = async (who: TestAccount) => {
    const code = await codeFor(who);
    return async (): Promise<string> => {
      const { code: exit, text } = await script.run({ email: who.email, code });
      const refusal = /^Refused \((\w+)\)/.exec(text)?.[1];
      expect(exit).toBe(refusal ? 1 : 0);
      return refusal ?? (text.startsWith('Done: ') ? PASSED : ALREADY);
    };
  };

  /**
   * `first` commits first (or is refused first), and `second` runs against it: `first` holds at the end
   * of its transaction until the database has made `second` start again. Whichever process each is in.
   */
  async function overlapping<A, B>(
    first: () => Promise<A>,
    second: () => Promise<B>,
  ): Promise<[A, B]> {
    const [written, turnedAway] = [gate(), gate()];
    let begun = 0;
    let attempts = 0;
    const spies = [connection, script.connection].map((one) => {
      const real = one.transaction.bind(one);
      return vi.spyOn(one, 'transaction').mockImplementation((work, options) => {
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
    });
    const one = first();
    await written.opened;
    const two = second().finally(turnedAway.open);
    const answers = await Promise.all([one, two]);
    for (const spy of spies) spy.mockRestore();
    expect(attempts).toBeGreaterThan(1); // they did meet
    return answers;
  }

  beforeAll(async () => {
    app = await createOfficesApp(db, { R2_PRIVATE_BUCKET: 'test-private-bucket' }, [
      PrivacyRightsModule,
      AdminAccountsModule,
    ]);
    connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
    admin = await account();
    await app.makeAdmin(admin);
    script = await createPassOwnershipApp(db, {
      clock: app.harness.clock,
      gateway: new FakePaymentGateway(),
    });
  });

  afterAll(async () => {
    await script.close();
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
    const asked = await post(ana, '/api/office/owner-request', { memberId: ids.bia });
    expect(asked.status).toBe(200);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const owners = (await team()).filter(([, role]) => role === 'owner');
    expect(owners).toHaveLength(1);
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

  describe('the acceptance inside the product', () => {
    it('after the command: the request is gone', async () => {
      expect(await overlapping(await command(bia), accept)).toEqual([PASSED, NO_LONGER_VALID]);
      expect([await team(), await changes()]).toEqual([biaOwns(), 1]);
    });

    it('before it, by the same person: already the owner, with nothing more recorded', async () => {
      expect(await overlapping(accept, await command(bia))).toEqual([DONE, ALREADY]);
      expect([await team(), await changes()]).toEqual([biaOwns(), 1]);
      expect(await officeRow()).toMatchObject({ ownerChanges: [{ by: oid(ids.ana) }] });
    });

    it('before it, by another person: the code is out of date', async () => {
      expect(await overlapping(accept, await command(caio))).toEqual([DONE, 'CODE_OUT_OF_DATE']);
      expect([await team(), await changes()]).toEqual([biaOwns(), 1]);
    });
  });

  describe('a member who leaves', () => {
    it('another one, first: the person looks again', async () => {
      const passing = await command(bia);
      expect(await overlapping(() => leave(caio), passing)).toEqual([DONE, 'CODE_OUT_OF_DATE']);
      expect(await team()).toEqual(without(anaOwns(), ids.caio));
    });

    it('another one, after: both happen', async () => {
      expect(await overlapping(await command(bia), () => leave(caio))).toEqual([PASSED, DONE]);
      expect(await team()).toEqual(without(biaOwns(), ids.caio));
    });

    it('the one who takes over, first', async () => {
      const passing = await command(bia);
      expect(await overlapping(() => leave(bia), passing)).toEqual([
        DONE,
        'OFFICE_MEMBER_NOT_FOUND',
      ]);
      expect(await team()).toEqual(without(anaOwns(), ids.bia));
    });

    it('the one who takes over, after: the owner cannot leave', async () => {
      expect(await overlapping(await command(bia), () => leave(bia))).toEqual([
        PASSED,
        refused(409, 'OFFICE_HANDOVER_REQUIRED'),
      ]);
      expect(await team()).toEqual(biaOwns());
    });
  });

  describe('the account of who takes over', () => {
    it('deactivated first', async () => {
      const passing = await command(bia);
      const [deactivated, outcome] = await overlapping(() => deactivate(bia), passing);
      expect([deactivated.status, outcome]).toEqual([200, 'OFFICE_HANDOVER_TARGET_INACTIVE']);
      expect([await team(), await changes()]).toEqual([anaOwns(), 0]);
    });

    it('deactivated after: they own it, deactivated', async () => {
      const [outcome, deactivated] = await overlapping(await command(bia), () => deactivate(bia));
      expect([outcome, deactivated.status]).toEqual([PASSED, 200]);
      expect(await team()).toEqual(biaOwns());
    });

    it('closed first', async () => {
      const passing = await command(bia);
      expect(await overlapping(() => close(bia), passing)).toEqual([
        CLOSED,
        'OFFICE_MEMBER_NOT_FOUND',
      ]);
      expect(await team()).toEqual(without(anaOwns(), ids.bia));
    });

    it('closed after: refused, because they own an office with members', async () => {
      expect(await overlapping(await command(bia), () => close(bia))).toEqual([
        PASSED,
        refused(409, 'ACCOUNT_OWNS_OFFICE_WITH_MEMBERS'),
      ]);
      expect(await team()).toEqual(biaOwns());
    });

    it('BR-002-21: made an admin in the middle: the command starts again and is refused', async () => {
      const users = script.moduleRef.get(UsersService, { strict: false });
      const real = users.recordRelationshipChange.bind(users);
      const passing = await command(bia);
      const marker = vi
        .spyOn(users, 'recordRelationshipChange')
        .mockImplementationOnce(async (...args) => {
          // The transaction has its snapshot and the office's turn; the grant commits now.
          expect(await users.setAdminCapability(bia.id, true)).toBe(true);
          return real(...args);
        });

      expect(await passing()).toBe('ADMIN_ACCOUNT');

      expect(marker).toHaveBeenCalledTimes(2);
      expect([await team(), await changes()]).toEqual([anaOwns(), 0]);
    });

    it('BR-002-21: a grant that starts while the command is open waits for it, and then finds the owner', async () => {
      const users = app.harness.moduleRef.get(UsersService, { strict: false });
      const offices = script.moduleRef.get(OfficesRepository, { strict: false });
      const real = offices.recordOwnerChangeAcrossOwners.bind(offices);
      const passing = await command(bia);
      let granted: Promise<boolean> | undefined;
      let grantDone = false;
      vi.spyOn(offices, 'recordOwnerChangeAcrossOwners').mockImplementation(async (...args) => {
        await real(...args);
        granted ??= users.setAdminCapability(bia.id, true).then((matched) => {
          grantDone = true;
          return matched;
        });
        // Blocked by this transaction's write on the account.
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(grantDone).toBe(false);
      });

      expect(await passing()).toBe(PASSED);

      // The grant reads the relationships again after its write and undoes itself (grant-admin.ts).
      expect(await granted).toBe(true);
      expect(await app.offices.store.activeMembershipOf(bia.id)).toMatchObject({ role: 'owner' });
    });
  });

  describe('BR-009-22: an admin who closes the deactivated owner', () => {
    beforeEach(async () => {
      await deactivate(ana);
    });

    it('after the command: allowed', async () => {
      const [outcome, closed] = await overlapping(await command(bia), () => closeByAdmin(ana));
      expect([outcome, closed.status]).toEqual([PASSED, 200]);
      expect(await team()).toEqual(without(biaOwns(), ids.ana));
    });

    it('before it: refused, and the command goes on', async () => {
      const passing = await command(bia);
      expect(await overlapping(() => closeByAdmin(ana), passing)).toEqual([
        refused(409, 'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER'),
        PASSED,
      ]);
      expect(await team()).toEqual(biaOwns());
    });
  });

  describe('two runs at once', () => {
    it('of the same command: one change, recorded once', async () => {
      const passing = await command(bia);
      expect(await overlapping(passing, passing)).toEqual([PASSED, ALREADY]);
      expect([await team(), await changes()]).toEqual([biaOwns(), 1]);
    });

    it('to two people, each with a good code: one of them', async () => {
      const [toBia, toCaio] = [await command(bia), await command(caio)];
      expect(await overlapping(toBia, toCaio)).toEqual([PASSED, 'CODE_OUT_OF_DATE']);
      expect([await team(), await changes()]).toEqual([biaOwns(), 1]);
    });
  });
});
