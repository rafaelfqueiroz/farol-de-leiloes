// SPEC-011 BR-011-07, BR-011-11, BR-011-40, ADR-006 (TS-02): removing a member and leaving when
// something else happens to the office at the same moment, on a real MongoDB. The answers of the routes
// one at a time are in offices-changes-api.spec.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, mongo, Types } from 'mongoose';
import { type AccessContext, AccessContextFactory } from '../../src/access/access-context.js';
import { DomainError } from '../../src/common/errors/domain-error.js';
import { OfficesService } from '../../src/offices/offices.service.js';
import { answerOf, type TestAccount } from '../isolation/support/isolation-app.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { useTestDatabase } from '../support/test-database.js';

describe('SPEC-011: changes of the members of one office at the same moment', () => {
  const db = useTestDatabase();
  let app: OfficesApp;
  let offices: OfficesService;
  let connection: Connection;
  let counter = 0;
  let ana: TestAccount;
  let bia: TestAccount;
  let caio: TestAccount;
  let officeId: string;
  let ids: Record<'ana' | 'bia' | 'caio', string>;

  const account = (): Promise<TestAccount> => app.signUp(`r${(counter += 1)}`);
  const contextOf = (who: TestAccount): Promise<AccessContext> =>
    app.harness.moduleRef
      .get(AccessContextFactory, { strict: false })
      .forAccount({ userId: who.id, isAdmin: false });
  const officeRow = () =>
    connection.collection('offices').findOne({ _id: new Types.ObjectId(officeId) });
  const rows = () =>
    app.offices.memberships
      .find({ ownerId: new Types.ObjectId(officeId) })
      .sort({ _id: 1 })
      .toArray();
  const rowOf = (id: string) => app.offices.memberships.findOne({ _id: new Types.ObjectId(id) });
  const setRole = (id: string, role: 'owner' | 'member', session?: mongo.ClientSession) =>
    app.offices.memberships.updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { role } },
      session ? { session } : {},
    );
  const remove = (who: TestAccount, id: string) =>
    answerOf(app.as(who).delete(`/api/office/members/${id}`));
  const leave = (who: TestAccount) => answerOf(app.as(who).post('/api/office/leave'));

  beforeAll(async () => {
    app = await createOfficesApp(db);
    offices = app.harness.moduleRef.get(OfficesService, { strict: false });
    connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('the same member removed twice at once: one does it, the other finds nobody, one end is recorded', async () => {
    const answers = await Promise.all([remove(ana, ids.bia), remove(ana, ids.bia)]);

    expect(answers.map(({ status }) => status).sort()).toEqual([204, 404]);
    expect((await rowOf(ids.bia))?.['periods']).toHaveLength(1);
    expect(await officeRow()).toMatchObject({ memberChangeCount: 1 });
  });

  it('removed while leaving: one ending is recorded, whichever came first', async () => {
    const [removed, left] = await Promise.all([remove(ana, ids.bia), leave(bia)]);

    const row = await rowOf(ids.bia);
    expect(row).toMatchObject({ status: 'ended' });
    expect(row?.['periods']).toHaveLength(1);
    const [period] = row?.['periods'] as { endedHow: string; endedBy: Types.ObjectId }[];
    if (removed.status === 204) {
      expect(left).toEqual({ status: 403, body: { code: 'FORBIDDEN', context: {} } });
      expect(period).toMatchObject({ endedHow: 'removed', endedBy: new Types.ObjectId(ids.ana) });
    } else {
      expect(removed).toMatchObject({ status: 404, body: { code: 'OFFICE_MEMBER_NOT_FOUND' } });
      expect(left.status).toBe(204);
      expect(period).toMatchObject({ endedHow: 'left', endedBy: new Types.ObjectId(ids.bia) });
    }
    expect(await officeRow()).toMatchObject({ memberChangeCount: 1 });
  });

  it('two members removed at once: both go, and the office counted both', async () => {
    const answers = await Promise.all([remove(ana, ids.bia), remove(ana, ids.caio)]);

    expect(answers.map(({ status }) => status)).toEqual([204, 204]);
    expect((await rows()).map((row) => row['status'])).toEqual(['active', 'ended', 'ended']);
    expect(await officeRow()).toMatchObject({ memberChangeCount: 2 });
  });

  describe('what the request knew when it began is read again inside the transaction', () => {
    it('BR-011-05: whoever is no longer the owner removes nobody', async () => {
      const ctx = await contextOf(ana);
      await setRole(ids.ana, 'member');
      await setRole(ids.bia, 'owner');

      await expect(offices.removeMember(ctx, ids.caio)).rejects.toEqual(
        new DomainError('OFFICE_OWNER_REQUIRED'),
      );

      expect((await rows()).map((row) => row['status'])).toEqual(['active', 'active', 'active']);
      expect(await officeRow()).toMatchObject({ memberChangeCount: 0 });
    });

    it('BR-011-03: nor does the former owner rename the office', async () => {
      const ctx = await contextOf(ana);
      await setRole(ids.ana, 'member');

      await expect(offices.rename(ctx, 'Tomado')).rejects.toEqual(
        new DomainError('OFFICE_OWNER_REQUIRED'),
      );

      expect(await officeRow()).toMatchObject({ name: 'Azul Assessoria', renames: [] });
    });

    it('BR-011-12: whoever is no longer in the office changes nothing in it, though in another now', async () => {
      const [asOwner, asMember] = [await contextOf(ana), await contextOf(bia)];
      await app.offices.end(ana);
      await app.offices.end(bia);
      await app.offices.create('Verde Assessoria', ana);
      const before = await rows();

      for (const attempt of [
        () => offices.removeMember(asOwner, ids.caio),
        () => offices.rename(asOwner, 'Tomado'),
        () => offices.leave(asMember),
      ]) {
        await expect(attempt()).rejects.toEqual(new DomainError('FORBIDDEN'));
      }

      expect(await rows()).toEqual(before);
      expect(await officeRow()).toMatchObject({ name: 'Azul Assessoria', memberChangeCount: 0 });
    });

    it('BR-011-40: a member who became the owner meanwhile cannot leave', async () => {
      const ctx = await contextOf(bia);
      await setRole(ids.ana, 'member');
      await setRole(ids.bia, 'owner');

      await expect(offices.leave(ctx)).rejects.toEqual(new DomainError('OFFICE_HANDOVER_REQUIRED'));

      expect(await rowOf(ids.bia)).toMatchObject({ status: 'active', role: 'owner' });
    });

    it('a removal waits for the change that has the office’s turn, and then sees it', async () => {
      const ctx = await contextOf(ana);
      // When the removal asks for the turn a second time, it has been refused it once.
      const repository = app.offices.repository;
      const takeMemberTurn = repository.takeMemberTurn.bind(repository);
      let asked = 0;
      const refusedOnce = new Promise<void>((resolve) => {
        vi.spyOn(repository, 'takeMemberTurn').mockImplementation((...args) => {
          asked += 1;
          if (asked > 1) resolve();
          return takeMemberTurn(...args);
        });
      });
      let outcome: Promise<unknown> | undefined;

      await app.offices.transaction(async (session) => {
        // Another change of the same office, which takes the ownership from Ana, not committed yet.
        await connection
          .collection('offices')
          .updateOne(
            { _id: new Types.ObjectId(officeId) },
            { $inc: { memberChangeCount: 1 } },
            { session },
          );
        await setRole(ids.ana, 'member', session);
        outcome ??= offices.removeMember(ctx, ids.caio).then(
          () => 'removed',
          (error: unknown) => error,
        );
        await Promise.race([outcome, refusedOnce]);
      });

      expect(await outcome).toEqual(new DomainError('OFFICE_OWNER_REQUIRED'));
      expect(await rowOf(ids.caio)).toMatchObject({ status: 'active' });
      expect(await officeRow()).toMatchObject({ memberChangeCount: 1 });
    });
  });

  describe('the office’s turn', () => {
    it('AR-12: whoever does not conduct the office cannot take it, and nothing runs without it', async () => {
      const other = await account();
      await app.offices.create('Verde Assessoria', other);
      const ctx = await contextOf(other);
      const before = await officeRow();

      const error = await app.offices
        .transaction((session) => app.offices.repository.takeMemberTurn(ctx, officeId, session))
        .then(
          () => undefined,
          (reason: unknown) => reason as Error,
        );

      expect(error?.message).toMatch(/AR-12/);
      // A fault of the code, not an answer for a client; and no id in it (SC-15).
      expect(error).not.toBeInstanceOf(DomainError);
      expect(error?.message).not.toContain(officeId);
      expect(await officeRow()).toEqual(before);
    });

    it('BR-011-12: an office that went away since the request began is FORBIDDEN, never a fault', async () => {
      const [asOwner, asMember] = [await contextOf(ana), await contextOf(bia)];
      const office = { _id: new Types.ObjectId(officeId) };
      await connection.collection('offices').deleteOne(office);
      await app.offices.memberships.deleteMany({ ownerId: office._id });

      for (const attempt of [
        () => offices.removeMember(asOwner, ids.caio),
        () => offices.leave(asMember),
      ]) {
        await expect(attempt()).rejects.toEqual(new DomainError('FORBIDDEN'));
      }
    });
  });

  it('BR-011-11: the write itself never ends the owner’s row', async () => {
    const ctx = await contextOf(ana);

    const ended = await app.offices.transaction((session) =>
      app.offices.store.endMember(
        ctx,
        { id: ids.ana, by: ids.ana, how: 'left', at: new Date('2099-02-10T12:00:00.000Z') },
        session,
      ),
    );

    expect(ended).toBe(false);
    expect(await rowOf(ids.ana)).toMatchObject({ status: 'active', role: 'owner' });
  });

  describe('ADR-006: one transaction', () => {
    /** The next ending is written, and then `error` interrupts the transaction. */
    const interruptAfterEnding = (error: Error) => {
      const store = app.offices.store;
      const endMember = store.endMember.bind(store);
      return vi.spyOn(store, 'endMember').mockImplementationOnce(async (...args) => {
        await endMember(...args);
        throw error;
      });
    };

    it('a failure after the ending leaves nothing half done', async () => {
      const [membersBefore, officeBefore] = [await rows(), await officeRow()];
      interruptAfterEnding(new Error('later step failed'));

      await expect(offices.removeMember(await contextOf(ana), ids.bia)).rejects.toThrow(
        'later step failed',
      );

      expect(await rows()).toEqual(membersBefore);
      expect(await officeRow()).toEqual(officeBefore);
    });

    it('an attempt the database asks to repeat is recorded once', async () => {
      const transient = new mongo.MongoServerError({ message: 'try again', code: 112 });
      transient.addErrorLabel('TransientTransactionError');
      const endMember = interruptAfterEnding(transient);

      await offices.removeMember(await contextOf(ana), ids.bia);

      expect(endMember).toHaveBeenCalledTimes(2);
      expect((await rowOf(ids.bia))?.['periods']).toHaveLength(1);
      expect(await officeRow()).toMatchObject({ memberChangeCount: 1 });
    });

    it('BR-011-03: two renames at once are both recorded, and the last one stands', async () => {
      const ctx = await contextOf(ana);
      await Promise.all([offices.rename(ctx, 'Verde'), offices.rename(ctx, 'Rosa')]);

      const row = await officeRow();
      expect(row?.['renames']).toHaveLength(2);
      expect(['Verde', 'Rosa']).toContain(row?.['name']);
    });
  });
});
