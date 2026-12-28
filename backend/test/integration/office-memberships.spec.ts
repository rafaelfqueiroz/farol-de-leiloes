// SPEC-011 BR-011-04, BR-011-05, BR-011-07, BR-011-39, BR-002-21 (TS-02): the memberships store and
// the account marker on a real MongoDB, races included, and the three real sources built on them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import { StoredMembershipSource } from '../../src/access/relationships/stored-membership.source.js';
import { StoredAccountOfficesSource } from '../../src/offices/stored-account-offices.source.js';
import { StoredOfficeMembersSource } from '../../src/offices/stored-office-members.source.js';
import { UsersService } from '../../src/users/users.service.js';
import type { TestAccount } from '../isolation/support/isolation-app.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { useTestDatabase } from '../support/test-database.js';

const JAN = new Date('2099-01-10T12:00:00.000Z');
const FEB = new Date('2099-02-10T12:00:00.000Z');
const MAR = new Date('2099-03-10T12:00:00.000Z');
const DUPLICATE_KEY = { code: 11000 };

describe('SPEC-011 memberships on MongoDB', () => {
  const db = useTestDatabase();
  let app: OfficesApp;
  let users: UsersService;
  let connection: Connection;
  let counter = 0;

  const account = (name?: string): Promise<TestAccount> => app.signUp(`m${(counter += 1)}`, name);
  const setUser = (who: TestAccount, set: Record<string, unknown>) =>
    connection.collection('users').updateOne({ _id: new Types.ObjectId(who.id) }, { $set: set });
  const userOf = (who: TestAccount) =>
    connection.collection('users').findOne({ _id: new Types.ObjectId(who.id) });
  const activeOf = (filter: Record<string, unknown>) =>
    app.offices.memberships.countDocuments({ ...filter, status: 'active' });

  beforeAll(async () => {
    app = await createOfficesApp(db);
    users = app.harness.moduleRef.get(UsersService, { strict: false });
    connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
  });

  afterAll(async () => {
    await app.close();
  });

  describe('joining', () => {
    it('BR-011-04: two joins of one account to two offices at once leave exactly one', async () => {
      const [ana, bia, caio] = [await account(), await account(), await account()];
      const [x, y] = [await app.offices.create('X', ana), await app.offices.create('Y', bia)];

      const results = await Promise.allSettled([
        app.offices.join(x, caio),
        app.offices.join(y, caio),
      ]);

      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
        reason: DUPLICATE_KEY,
      });
      expect(await activeOf({ userId: new Types.ObjectId(caio.id) })).toBe(1);
    });

    it('BR-011-04: a member of one office cannot join another, nor the same one twice', async () => {
      const [ana, bia, caio] = [await account(), await account(), await account()];
      const [x, y] = [await app.offices.create('X', ana), await app.offices.create('Y', bia)];
      await app.offices.join(x, caio);

      await expect(app.offices.join(y, caio)).rejects.toMatchObject(DUPLICATE_KEY);
      await expect(app.offices.join(x, caio)).rejects.toMatchObject(DUPLICATE_KEY);

      expect(await app.offices.store.activeMembershipOf(caio.id)).toMatchObject({ officeId: x });
      expect(await app.offices.store.membershipsOfAccount(caio.id)).toHaveLength(1);
    });

    it('BR-011-39: two owners of one office at once leave one', async () => {
      const [ana, bia, caio] = [await account(), await account(), await account()];
      const x = await app.offices.create('X', ana);
      await app.offices.end(ana);

      const results = await Promise.allSettled([
        app.offices.join(x, bia, { role: 'owner' }),
        app.offices.join(x, caio, { role: 'owner' }),
      ]);

      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await activeOf({ ownerId: new Types.ObjectId(x), role: 'owner' })).toBe(1);
    });

    it('BR-011-07: whoever returns has the same row and code, a new period and the new role', async () => {
      const [ana, bia] = [await account(), await account()];
      const x = await app.offices.create('X', ana);
      const first = await app.offices.join(x, bia, { at: JAN });
      await app.offices.end(bia, FEB);
      expect(await app.offices.store.activeMembershipOf(bia.id)).toBeNull();

      const again = await app.offices.join(x, bia, { at: MAR });

      expect(first.code).toMatch(/^[0-9a-f]{10}$/);
      expect(again).toEqual({
        ...first,
        since: MAR,
        periods: [
          { joinedAt: JAN, endedAt: FEB, endedBy: null, endedHow: null },
          { joinedAt: MAR, endedAt: null, endedBy: null, endedHow: null },
        ],
      });
      expect(await app.offices.store.membershipsOfAccount(bia.id)).toEqual([again]);
    });

    it('BR-011-07: the code is of the person IN that office: another office gives another', async () => {
      const [ana, bia, caio] = [await account(), await account(), await account()];
      const [x, y] = [await app.offices.create('X', ana), await app.offices.create('Y', bia)];
      const inX = await app.offices.join(x, caio);
      await app.offices.end(caio);
      const inY = await app.offices.join(y, caio);

      expect(inY.id).not.toBe(inX.id);
      expect(inY.code).not.toBe(inX.code);
      expect(
        (await app.offices.store.membershipsOfAccount(caio.id)).map((held) => [
          held.officeId,
          held.active,
        ]),
      ).toEqual([
        [x, false],
        [y, true],
      ]);
    });

    it('a transaction that fails after the join leaves nothing: no office, no membership, no marker', async () => {
      const ana = await account();
      const before = await userOf(ana);
      const officesBefore = await connection.collection('offices').countDocuments();

      await expect(
        app.offices.transaction(async (session) => {
          const officeId = await app.offices.repository.createByFirstPayment(
            { name: 'X', subscriptionRef: 'ref-rollback' },
            session,
          );
          await app.offices.store.join(
            { officeId, accountId: ana.id, role: 'owner', at: JAN },
            session,
          );
          throw new Error('later step failed');
        }),
      ).rejects.toThrow('later step failed');

      expect(await userOf(ana)).toEqual(before);
      expect(await connection.collection('offices').countDocuments()).toBe(officesBefore);
      expect(await app.offices.store.membershipsOfAccount(ana.id)).toEqual([]);
    });

    it('BR-011-02: one subscription makes one office', async () => {
      const make = () =>
        app.offices.transaction((session) =>
          app.offices.repository.createByFirstPayment(
            { name: 'X', subscriptionRef: 'ref-once' },
            session,
          ),
        );
      const id = await make();

      await expect(make()).rejects.toMatchObject(DUPLICATE_KEY);
      // BR-011-01: the office owns itself.
      expect(
        await connection.collection('offices').findOne({ subscriptionRef: 'ref-once' }),
      ).toMatchObject({
        _id: new Types.ObjectId(id),
        ownerType: 'office',
        ownerId: new Types.ObjectId(id),
      });
    });
  });

  describe('BR-002-21: the account marker', () => {
    const mark = (who: TestAccount) =>
      app.offices.transaction((session) => users.recordRelationshipChange(who.id, session));

    it.each([
      ['an admin', { isAdmin: true }],
      ['a deactivated account', { status: 'deactivated' }],
      ['a closed account', { status: 'closed' }],
      ['an unfinished sign-up', { status: 'pending' }],
    ])('refuses %s and writes nothing', async (_label, state) => {
      const who = await account();
      await setUser(who, state);
      const before = await userOf(who);

      expect(await mark(who)).toBe(false);

      expect(await userOf(who)).toEqual(before);
    });

    it.each([
      ['an admin', { isAdmin: true }],
      ['a deactivated account', { status: 'deactivated' }],
      ['a closed account', { status: 'closed' }],
    ])(
      'join alone refuses %s: no row, and not the office of the same transaction',
      async (_label, state) => {
        const who = await account();
        await setUser(who, state);
        const subscriptionRef = new Types.ObjectId().toHexString();

        await expect(
          app.offices.transaction(async (session) => {
            const officeId = await app.offices.repository.createByFirstPayment(
              { name: 'X', subscriptionRef },
              session,
            );
            await app.offices.store.join(
              { officeId, accountId: who.id, role: 'owner', at: JAN },
              session,
            );
          }),
        ).rejects.toMatchObject({ name: 'RelationshipRefusedError' });

        expect(await app.offices.store.membershipsOfAccount(who.id)).toEqual([]);
        expect(await connection.collection('offices').countDocuments({ subscriptionRef })).toBe(0);
      },
    );

    it('counts each change on an active account and leaves updatedAt alone', async () => {
      const who = await account();
      const before = await userOf(who);

      expect(await mark(who)).toBe(true);
      expect(await mark(who)).toBe(true);

      expect(await userOf(who)).toEqual({ ...before, relationshipChangeCount: 2 });
    });

    it('a grant that lands in the middle of the join makes it start again, and it is refused', async () => {
      const [ana, bia] = [await account(), await account()];
      const x = await app.offices.create('X', ana);
      let attempts = 0;

      await expect(
        app.offices.transaction(async (session) => {
          attempts += 1;
          // The transaction's snapshot is taken here, before the grant.
          await connection
            .collection('users')
            .findOne({ _id: new Types.ObjectId(bia.id) }, { session });
          if (attempts === 1) expect(await users.setAdminCapability(bia.id, true)).toBe(true);
          await app.offices.store.join(
            { officeId: x, accountId: bia.id, role: 'member', at: JAN },
            session,
          );
        }),
      ).rejects.toMatchObject({ name: 'RelationshipRefusedError' });

      expect(attempts).toBe(2);
      expect(await app.offices.store.membershipsOfAccount(bia.id)).toEqual([]);
    });

    it('a grant that starts while the join is open waits for it, and then reads the membership', async () => {
      const [ana, bia] = [await account(), await account()];
      const x = await app.offices.create('X', ana);
      let granted: Promise<boolean> | undefined;
      let grantDone = false;

      await app.offices.transaction(async (session) => {
        await app.offices.store.join(
          { officeId: x, accountId: bia.id, role: 'member', at: JAN },
          session,
        );
        granted ??= users.setAdminCapability(bia.id, true).then((matched) => {
          grantDone = true;
          return matched;
        });
        // The grant is blocked by this transaction's write on the account.
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(grantDone).toBe(false);
      });

      // Today's grant re-reads the relationships after its write and undoes itself (grant-admin.ts).
      expect(await granted).toBe(true);
      expect(
        await new StoredMembershipSource(app.offices.store).activeMemberships(bia.id),
      ).toHaveLength(1);
    });
  });

  describe('reading', () => {
    it('BR-011-05: the real membership source answers the office and the role, and nothing once it ended', async () => {
      const source = new StoredMembershipSource(app.offices.store);
      const [ana, bia] = [await account(), await account()];
      const x = await app.offices.create('X', ana);
      await app.offices.join(x, bia);

      expect(await source.activeMemberships(ana.id)).toEqual([{ officeId: x, role: 'owner' }]);
      expect(await source.activeMemberships(bia.id)).toEqual([{ officeId: x, role: 'member' }]);
      await app.offices.end(bia);
      expect(await source.activeMemberships(bia.id)).toEqual([]);
    });

    it('for #320: the other members whose account is not closed, a deactivated one included', async () => {
      const [ana, bia, caio, davi, other] = [
        await account(),
        await account(),
        await account(),
        await account(),
        await account(),
      ];
      const x = await app.offices.create('X', ana);
      await app.offices.create('Y', other);
      for (const member of [bia, caio, davi]) await app.offices.join(x, member);
      await setUser(bia, { status: 'deactivated' });
      await setUser(caio, { status: 'closed' });
      await app.offices.end(davi);

      const others = await app.offices.store.otherMembersNotClosed(x, ana.id);

      expect(others.map((member) => member.accountId)).toEqual([bia.id]);
      expect(
        (await app.offices.store.otherMembersNotClosed(x, bia.id)).map(
          (member) => member.accountId,
        ),
      ).toEqual([ana.id]);
    });

    it('BR-012-20, BR-009-15: the members source answers the contacts of active accounts, with their role', async () => {
      const source = app.harness.moduleRef.get(StoredOfficeMembersSource, { strict: false });
      const [ana, bia, caio, davi] = [
        await account('Ana Ficticia'),
        await account('Bia Ficticia'),
        await account(),
        await account(),
      ];
      const x = await app.offices.create('X', ana);
      for (const member of [bia, caio, davi]) await app.offices.join(x, member);
      await setUser(bia, { emailVerified: false });
      await setUser(caio, { status: 'deactivated' });
      await setUser(davi, { status: 'closed' });

      const contacts = [...(await source.memberContacts(x))].sort((a, b) =>
        a.name.localeCompare(b.name),
      );

      expect(contacts).toEqual([
        { email: ana.email, name: 'Ana Ficticia', emailVerified: true, role: 'owner' },
        { email: bia.email, name: 'Bia Ficticia', emailVerified: false, role: 'member' },
      ]);
      expect(await source.memberContacts(new Types.ObjectId().toHexString())).toEqual([]);
    });

    it('SPEC-012 BR-012-31: the same source names the present owner, deactivated or not, and nobody once closed', async () => {
      const source = app.harness.moduleRef.get(StoredOfficeMembersSource, { strict: false });
      const [ana, bia] = [await account('Ana Ficticia'), await account('Bia Ficticia')];
      const x = await app.offices.create('X', ana);
      await app.offices.join(x, bia);
      const owner = { accountId: ana.id, email: ana.email, name: 'Ana Ficticia' };

      expect(await source.presentOwner(x)).toEqual(owner);
      await setUser(ana, { status: 'deactivated' });
      expect(await source.presentOwner(x)).toEqual(owner);
      await setUser(ana, { status: 'closed' });
      expect(await source.presentOwner(x)).toBeNull();
      expect(await source.presentOwner(new Types.ObjectId().toHexString())).toBeNull();
    });

    it('BR-009-13, BR-009-16: the account-offices source names the office, also of a deactivated account', async () => {
      const source = app.harness.moduleRef.get(StoredAccountOfficesSource, { strict: false });
      const [ana, bia] = [await account(), await account()];
      const x = await app.offices.create('Azul Assessoria', ana);
      await setUser(ana, { status: 'deactivated' });

      expect(await source.officesOf(ana.id)).toEqual([{ id: x, name: 'Azul Assessoria' }]);
      expect(await source.officesOf(bia.id)).toEqual([]);
    });
  });
});
