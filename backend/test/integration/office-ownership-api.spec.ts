// SPEC-011 BR-011-05, BR-011-07, BR-011-12, BR-011-38, BR-011-39, BR-010-05, BR-008-08, BR-008-33:
// passing the ownership of an office (ask, cancel, accept, decline, dismiss) and its e-mail, through
// the real API with the REAL membership source and live sessions. Every name and address is fake
// (TS-27). What happens at the same moment is in office-ownership-races.spec.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import request from 'supertest';
import { TemporaryMailError } from '../../src/email/mailer.js';
import { createOpenApiDocument } from '../../src/openapi.js';
import {
  answerOf,
  PASSWORD,
  RANDOM_ID,
  type TestAccount,
} from '../isolation/support/isolation-app.js';
import { DAY } from '../fakes/fake-clock.js';
import { expectNoneLogged, spyOnLogger } from '../support/logger-spy.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { useTestDatabase } from '../support/test-database.js';
import type { FakeOfficePlan } from '../fakes/fake-access-sources.js';

const JAN = new Date('2099-01-10T12:00:00.000Z');
const PLAN: FakeOfficePlan = {
  advisorPlanActive: true,
  readOnly: false,
  entitlements: ['advisor'],
};
const refused = (status: number, code: string, context = {}) => ({
  status,
  body: { code, context },
});
const NO_LONGER_VALID = refused(404, 'OFFICE_HANDOVER_REQUEST_NOT_FOUND');
const DONE = { status: 204, body: {} };
const later = (at: Date, ms: number) => new Date(at.getTime() + ms);
const oid = (id: string) => new Types.ObjectId(id);

describe('SPEC-011: passing the ownership of an office', () => {
  const db = useTestDatabase();
  let app: OfficesApp;
  let connection: Connection;
  let counter = 0;
  /** A new office for each test: Ana owns it, Bia and Caio are members. */
  let ana: TestAccount;
  let bia: TestAccount;
  let caio: TestAccount;
  let officeId: string;
  let ids: Record<'ana' | 'bia' | 'caio', string>;

  /** Seven days outlive a session, so everybody signs in again. */
  const signInAgain = async () => {
    const again = async (who: TestAccount): Promise<TestAccount> => {
      const server = app.harness.app.getHttpServer() as Parameters<typeof request>[0];
      const { body } = await request(server)
        .post('/api/auth/login')
        .send({ email: who.email, password: PASSWORD })
        .expect(200);
      return { ...who, token: (body as { accessToken: string }).accessToken };
    };
    [ana, bia, caio] = [await again(ana), await again(bia), await again(caio)];
  };
  const account = (name?: string): Promise<TestAccount> => app.signUp(`t${(counter += 1)}`, name);
  const setUser = (who: TestAccount, set: Record<string, unknown>) =>
    connection.collection('users').updateOne({ _id: oid(who.id) }, { $set: set });
  const officeRow = () => connection.collection('offices').findOne({ _id: oid(officeId) });
  const rowOf = (id: string) => app.offices.memberships.findOne({ _id: oid(id) });
  const setPlan = (readOnly: boolean) => {
    app.sources.plans = { [officeId]: { ...PLAN, readOnly } };
  };
  const now = () => app.harness.clock.now();
  const mails = () => app.harness.mailbox.ownershipRequests;
  const logsOf = (who: TestAccount) =>
    connection
      .collection('notificationlogs')
      .find({ userId: oid(who.id), eventType: 'OFFICE_OWNERSHIP_REQUEST' })
      .toArray();

  const ROUTE = '/api/office/owner-request';
  const ask = (who: TestAccount, memberId: unknown) =>
    answerOf(app.as(who).post(ROUTE).send({ memberId }));
  const cancel = (who: TestAccount) => answerOf(app.as(who).delete(ROUTE));
  const accept = (who: TestAccount) => answerOf(app.as(who).post(`${ROUTE}/accept`));
  const decline = (who: TestAccount) => answerOf(app.as(who).post(`${ROUTE}/decline`));
  const dismiss = (who: TestAccount) => answerOf(app.as(who).post(`${ROUTE}/dismiss`));
  const remove = (who: TestAccount, id: string) =>
    answerOf(app.as(who).delete(`/api/office/members/${id}`));
  const seenBy = async (who: TestAccount) =>
    ((await app.as(who).get('/api/office').expect(200)).body as { ownerRequest: unknown })
      .ownerRequest;
  const roles = async () =>
    (await app.offices.memberships.find({ ownerId: oid(officeId) }).toArray())
      .filter((row) => row['status'] === 'active')
      .map((row) => [row['_id'].toHexString(), row['role']]);

  beforeAll(async () => {
    app = await createOfficesApp(db, { TERMS_ENFORCEMENT_ENABLED: 'true' });
    connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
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
    setPlan(false);
    mails().length = 0;
    app.harness.mailbox.failFor.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('POST /api/office/owner-request', () => {
    it('BR-011-39: the owner asks a colleague: 7 days to answer, one e-mail, and nothing changes yet', async () => {
      const at = now();

      const answer = await ask(ana, ids.bia);

      const open = {
        memberId: ids.bia,
        memberName: 'Bia Colega',
        status: 'open',
        requestedAt: at.toISOString(),
        validUntil: later(at, 7 * DAY).toISOString(),
      };
      expect(answer).toEqual({
        status: 200,
        body: {
          id: officeId,
          name: 'Azul Assessoria',
          role: 'owner',
          memberSince: JAN.toISOString(),
          ownerName: 'Ana Titular',
          ownerRequest: { ...open, emailSent: true },
          planLapsed: false,
          readOnlyAt: null,
        },
      });
      expect((await app.as(ana).get('/api/office').expect(200)).body).toEqual(answer.body);
      expect(await seenBy(bia)).toEqual(open);
      expect(mails()).toEqual([
        {
          email: bia.email,
          request: {
            ownerName: 'Ana Titular',
            officeName: 'Azul Assessoria',
            until: later(at, 7 * DAY),
            planEnded: false,
          },
        },
      ]);
      expect(await officeRow()).toMatchObject({
        ownerRequest: {
          to: oid(ids.bia),
          by: oid(ids.ana),
          askedAt: at,
          until: later(at, 7 * DAY),
        },
        ownerChanges: [],
        memberChangeCount: 1,
      });
      expect(await rowOf(ids.bia)).toMatchObject({ role: 'member', ownerRequestEmailAt: at });
      expect(await rowOf(ids.ana)).toMatchObject({ role: 'owner', status: 'active' });
    });

    it('BR-011-39: a member it was not made to sees nothing of it, open or ended', async () => {
      await ask(ana, ids.bia);
      expect(await seenBy(caio)).toBeNull();
      await decline(bia);
      expect(await seenBy(caio)).toBeNull();
    });

    it('BR-008-33: the attempt is in the delivery log, as sent, and no account is in the office', async () => {
      app.harness.mailbox.senderMessageId = 'mensagem-ficticia-1';
      await ask(ana, ids.bia);
      app.harness.mailbox.senderMessageId = undefined;

      expect(await logsOf(bia)).toMatchObject([
        { recipient: bia.email, success: true, senderMessageId: 'mensagem-ficticia-1' },
      ]);
      const office = JSON.stringify(await officeRow());
      for (const who of [ana, bia]) expect(office).not.toContain(who.id);
    });

    it.each([
      ['from the lapse on, in the grace period', { ...PLAN, lapsed: true }],
      ['once the office is read-only', { ...PLAN, readOnly: true }],
      ['when the plan is not known', undefined],
    ])(
      'BR-012-21, BR-012-28: the e-mail says that the plan has ended %s, and asking still works',
      async (_label, plan) => {
        app.sources.plans = plan ? { [officeId]: plan } : {};

        expect(await ask(ana, ids.bia)).toMatchObject({ status: 200 });

        expect(mails()[0]?.request.planEnded).toBe(true);
      },
    );

    it('BR-002-12: whoever is not a current colleague is the same 404', async () => {
      await remove(ana, ids.caio);
      const gone = await account();
      const closed = await app.offices.join(officeId, gone, { at: JAN });
      await setUser(gone, { status: 'closed' });
      const before = await officeRow();

      for (const id of ['nope', RANDOM_ID, bia.id, ids.caio, closed.id]) {
        expect(await ask(ana, id), id).toEqual(refused(404, 'OFFICE_MEMBER_NOT_FOUND'));
      }

      expect(await officeRow()).toEqual(before);
      expect(mails()).toEqual([]);
    });

    it('Q15: a colleague whose account is deactivated cannot be asked', async () => {
      await setUser(bia, { status: 'deactivated' });

      expect(await ask(ana, ids.bia)).toEqual(refused(409, 'OFFICE_HANDOVER_TARGET_INACTIVE'));

      expect(await officeRow()).not.toHaveProperty('ownerRequest');
      expect(mails()).toEqual([]);
    });

    it('the owner cannot ask themselves, nor send another field', async () => {
      for (const id of [ids.ana, ids.ana.toUpperCase()]) {
        expect(await ask(ana, id)).toEqual(
          refused(400, 'VALIDATION_FAILED', { fields: ['memberId'] }),
        );
      }
      for (const [body, field] of [
        [{}, 'memberId'],
        [{ memberId: { $ne: null } }, 'memberId'],
        [{ memberId: ids.bia, officeId }, 'officeId'],
      ] as const) {
        expect(await answerOf(app.as(ana).post(ROUTE).send(body))).toEqual(
          refused(400, 'VALIDATION_FAILED', { fields: [field] }),
        );
      }
      expect(await officeRow()).not.toHaveProperty('ownerRequest');
    });

    it('takes an id in capital letters', async () => {
      expect(await ask(ana, ids.bia.toUpperCase())).toMatchObject({ status: 200 });
      expect(await officeRow()).toMatchObject({ ownerRequest: { to: oid(ids.bia) } });
    });

    it('BR-011-39: one request at a time: another is refused until this one is cancelled', async () => {
      await ask(ana, ids.bia);
      const before = await officeRow();

      for (const id of [ids.caio, ids.bia]) {
        expect(await ask(ana, id)).toEqual(refused(409, 'OFFICE_HANDOVER_REQUEST_OPEN'));
      }

      expect(await officeRow()).toEqual(before);
      expect(await cancel(ana)).toEqual(DONE);
      expect(await ask(ana, ids.caio)).toMatchObject({ status: 200 });
      expect(mails().map(({ email }) => email)).toEqual([bia.email, caio.email]);
    });
  });

  describe('Q27: one e-mail in 24 hours to the same colleague', () => {
    it('cancelling and asking again does not pass it; the refusal says from when it works', async () => {
      const at = now();
      await ask(ana, ids.bia);
      await cancel(ana);
      const limited = refused(429, 'OFFICE_HANDOVER_EMAIL_LIMITED', {
        availableAt: later(at, DAY).toISOString(),
      });

      expect(await ask(ana, ids.bia)).toEqual(limited);
      app.harness.clock.advance(DAY - 1);
      expect(await ask(ana, ids.bia)).toEqual(limited);
      expect(mails()).toHaveLength(1);
      expect(await officeRow()).not.toHaveProperty('ownerRequest');

      app.harness.clock.advance(1);
      expect(await ask(ana, ids.bia)).toMatchObject({ status: 200 });
      expect(mails()).toHaveLength(2);
    });

    it('it is kept on the colleague: leaving and coming back does not pass it, another office does not count', async () => {
      await ask(ana, ids.bia);
      await remove(ana, ids.bia);
      await app.offices.join(officeId, bia, { at: now() });

      expect(await ask(ana, ids.bia)).toMatchObject({
        status: 429,
        body: { code: 'OFFICE_HANDOVER_EMAIL_LIMITED' },
      });

      await remove(ana, ids.bia);
      const dora = await account('Dora Titular');
      const other = await app.offices.create('Verde Assessoria', dora);
      const there = await app.offices.join(other, bia);
      expect(await ask(dora, there.id)).toMatchObject({ status: 200 });
    });

    it('BR-008-32: when it fails, the request stays, the failure is recorded and asking again works at once', async () => {
      app.harness.mailbox.failFor.add(bia.email);

      const answer = await ask(ana, ids.bia);

      expect(answer).toMatchObject({
        status: 200,
        body: { ownerRequest: { memberId: ids.bia, status: 'open', emailSent: false } },
      });
      expect(await seenBy(bia)).toMatchObject({ status: 'open' });
      expect(await seenBy(bia)).not.toHaveProperty('emailSent');
      expect(await rowOf(ids.bia)).not.toHaveProperty('ownerRequestEmailAt');
      expect(await logsOf(bia)).toMatchObject([{ success: false, recipient: bia.email }]);
      // Only to the same colleague: it is still the one open request.
      expect(await ask(ana, ids.caio)).toEqual(refused(409, 'OFFICE_HANDOVER_REQUEST_OPEN'));

      app.harness.mailbox.failFor.clear();
      app.harness.clock.advance(60_000);
      const again = now();
      expect(await ask(ana, ids.bia)).toMatchObject({
        status: 200,
        body: { ownerRequest: { emailSent: true, requestedAt: again.toISOString() } },
      });
      expect(mails()).toHaveLength(1);
      expect(await officeRow()).toMatchObject({
        ownerRequest: { until: later(again, 7 * DAY) },
      });
      expect(await accept(bia)).toEqual(DONE);
    });

    it('one whose outcome is unknown may have arrived, so it counts: no second e-mail that day', async () => {
      const at = now();
      vi.spyOn(app.harness.mailbox, 'sendOwnershipRequestEmail').mockRejectedValueOnce(
        new TemporaryMailError('ETIMEDOUT'),
      );

      expect(await ask(ana, ids.bia)).toMatchObject({
        status: 200,
        body: { ownerRequest: { memberId: ids.bia, status: 'open', emailSent: true } },
      });

      expect(await rowOf(ids.bia)).toMatchObject({ ownerRequestEmailAt: at });
      expect(await logsOf(bia)).toMatchObject([{ success: false, recipient: bia.email }]);
      expect(await ask(ana, ids.bia)).toEqual(refused(409, 'OFFICE_HANDOVER_REQUEST_OPEN'));
      await cancel(ana);
      expect(await ask(ana, ids.bia)).toEqual(
        refused(429, 'OFFICE_HANDOVER_EMAIL_LIMITED', {
          availableAt: later(at, DAY).toISOString(),
        }),
      );
      expect(mails()).toEqual([]);
      app.harness.clock.advance(DAY);
      expect(await ask(ana, ids.bia)).toMatchObject({ status: 200 });
      expect(mails()).toHaveLength(1);
    });

    it('a crash before the outcome is known still counts: the time is stored with the request', async () => {
      // What a server that stops during each send leaves behind. Read here and asserted below: an error
      // thrown in a send is taken for a failure of the e-mail.
      const left: unknown[] = [];
      vi.spyOn(app.harness.mailbox, 'sendOwnershipRequestEmail').mockImplementation(async () => {
        left.push({ colleague: await rowOf(ids.bia), office: await officeRow() });
        return {};
      });

      await ask(ana, ids.bia);

      expect(left).toMatchObject([
        {
          colleague: { ownerRequestEmailAt: now() },
          office: { ownerRequest: { to: oid(ids.bia), askedAt: now() } },
        },
      ]);
    });

    it('SC-15: neither a send nor a failure writes a name, an address or an id in the log', async () => {
      const logger = spyOnLogger();
      app.harness.mailbox.failFor.add(bia.email);
      await ask(ana, ids.bia);
      app.harness.mailbox.failFor.clear();
      await ask(ana, ids.bia);

      expect(mails()).toHaveLength(1);
      expectNoneLogged(logger.loggedText(), [
        bia.email,
        bia.id,
        ids.bia,
        'Bia Colega',
        'Ana Titular',
        'Azul Assessoria',
        officeId,
      ]);
    });
  });

  describe('POST /api/office/owner-request/accept', () => {
    it('BR-011-39, BR-011-07: the two change roles, and the office records who, to whom, by whom and when', async () => {
      await ask(ana, ids.bia);
      app.harness.clock.advance(60_000);
      const at = now();

      expect(await accept(bia)).toEqual(DONE);

      expect(await roles()).toEqual([
        [ids.ana, 'member'],
        [ids.bia, 'owner'],
        [ids.caio, 'member'],
      ]);
      const office = await officeRow();
      expect(office).toMatchObject({
        ownerChanges: [{ from: oid(ids.ana), to: oid(ids.bia), by: oid(ids.ana), at }],
        memberChangeCount: 2,
      });
      expect(office).not.toHaveProperty('ownerRequest');
      const user = await connection.collection('users').findOne({ _id: oid(bia.id) });
      expect(user).toMatchObject({ relationshipChangeCount: 2 }); // joining, and this
      expect((await app.as(caio).get('/api/office').expect(200)).body).toMatchObject({
        ownerName: 'Bia Colega',
        role: 'member',
        ownerRequest: null,
      });
      // The stay of each one goes on: nobody left and nobody joined.
      for (const id of [ids.ana, ids.bia]) {
        expect((await rowOf(id))?.['periods']).toEqual([{ joinedAt: JAN }]);
      }
    });

    it('BR-011-05, BR-011-12: the former owner is refused what the owner does on the next request, with the same session', async () => {
      const rename = (who: TestAccount) =>
        answerOf(app.as(who).patch('/api/office').send({ name: 'Verde Assessoria' }));
      await app.as(ana).get('/api/office').expect(200);
      await ask(ana, ids.bia);
      await accept(bia);
      const ownerOnly = refused(403, 'OFFICE_OWNER_REQUIRED');

      expect(await rename(ana)).toEqual(ownerOnly);
      expect(await remove(ana, ids.caio)).toEqual(ownerOnly);
      expect(await ask(ana, ids.caio)).toEqual(ownerOnly);
      expect(await cancel(ana)).toEqual(ownerOnly);
      expect((await app.as(ana).get('/api/office').expect(200)).body).toMatchObject({
        role: 'member',
      });
      // And the new one may, from the next request on; the former one can leave now.
      expect(await rename(bia)).toMatchObject({ status: 200, body: { role: 'owner' } });
      expect(await answerOf(app.as(ana).post('/api/office/leave'))).toEqual(DONE);
    });

    it('the ownership goes on to a third one and comes back: each change is kept, oldest first', async () => {
      await ask(ana, ids.bia);
      await accept(bia);
      await ask(bia, ids.caio);
      await accept(caio);
      await ask(caio, ids.ana);
      await accept(ana);

      const changes = (await officeRow())?.['ownerChanges'] as Record<string, Types.ObjectId>[];
      expect(changes.map((change) => [change['from'], change['to']])).toEqual([
        [oid(ids.ana), oid(ids.bia)],
        [oid(ids.bia), oid(ids.caio)],
        [oid(ids.caio), oid(ids.ana)],
      ]);
      expect((await roles()).filter(([, role]) => role === 'owner')).toEqual([[ids.ana, 'owner']]);
    });

    it('BR-011-38: works in a read-only office', async () => {
      setPlan(true);
      await ask(ana, ids.bia);

      expect(await accept(bia)).toEqual(DONE);

      expect(await rowOf(ids.bia)).toMatchObject({ role: 'owner' });
    });

    it('BR-011-39: day 7 is the last: a moment before it works, at that moment it does not', async () => {
      await ask(ana, ids.bia);
      app.harness.clock.advance(7 * DAY);
      await signInAgain();
      const before = await officeRow();

      expect(await accept(bia)).toEqual(NO_LONGER_VALID);
      expect(await decline(bia)).toEqual(NO_LONGER_VALID);
      expect(await officeRow()).toEqual(before);

      expect(await ask(ana, ids.caio)).toMatchObject({ status: 200 });
      app.harness.clock.advance(7 * DAY - 1);
      await signInAgain();
      expect(await accept(caio)).toEqual(DONE);
    });
  });

  describe('POST /api/office/owner-request/decline and how the owner learns it', () => {
    it('BR-011-39: nothing changes, the owner sees it until they dismiss it, and there is no other e-mail', async () => {
      await ask(ana, ids.bia);

      expect(await decline(bia)).toEqual(DONE);

      expect(await seenBy(ana)).toMatchObject({ memberId: ids.bia, status: 'declined' });
      expect(await seenBy(bia)).toBeNull();
      expect(await rowOf(ids.ana)).toMatchObject({ role: 'owner' });
      expect(mails()).toHaveLength(1);
      expect(await accept(bia)).toEqual(NO_LONGER_VALID);
      expect(await cancel(ana)).toEqual(NO_LONGER_VALID);

      expect(await dismiss(ana)).toEqual(DONE);
      expect(await seenBy(ana)).toBeNull();
      expect(await officeRow()).not.toHaveProperty('ownerRequest');
      expect(await dismiss(ana)).toEqual(DONE);
    });

    it('an expired one is shown the same way, and dismissed', async () => {
      await ask(ana, ids.bia);
      app.harness.clock.advance(7 * DAY);
      await signInAgain();

      expect(await seenBy(ana)).toMatchObject({ memberId: ids.bia, status: 'expired' });
      expect(await seenBy(bia)).toBeNull();
      expect(await dismiss(ana)).toEqual(DONE);
      expect(await seenBy(ana)).toBeNull();
    });

    it('dismissing never drops an open request, and a new request takes the place of the notice', async () => {
      await ask(ana, ids.bia);
      await decline(bia);
      expect(await ask(ana, ids.caio)).toMatchObject({ status: 200 });

      expect(await dismiss(ana)).toEqual(DONE);

      expect(await seenBy(ana)).toMatchObject({ memberId: ids.caio, status: 'open' });
    });
  });

  describe('when the request falls', () => {
    it('one and the same answer: cancelled, replaced, never made, and made to somebody else', async () => {
      expect(await accept(bia)).toEqual(NO_LONGER_VALID);
      await ask(ana, ids.bia);
      for (const answer of [await accept(caio), await decline(caio)]) {
        expect(answer).toEqual(NO_LONGER_VALID);
      }
      await cancel(ana);
      expect(await accept(bia)).toEqual(NO_LONGER_VALID);
      await ask(ana, ids.caio);
      expect(await accept(bia)).toEqual(NO_LONGER_VALID);
      expect(await decline(bia)).toEqual(NO_LONGER_VALID);
      expect(await roles()).toContainEqual([ids.ana, 'owner']);
    });

    it.each([
      ['is removed', () => remove(ana, ids.bia)],
      ['leaves', () => answerOf(app.as(bia).post('/api/office/leave'))],
    ])('the colleague %s: it is gone, and does not come back with them', async (_label, go) => {
      await ask(ana, ids.bia);

      expect(await go()).toEqual(DONE);

      expect(await officeRow()).not.toHaveProperty('ownerRequest');
      expect(await seenBy(ana)).toBeNull();
      await app.offices.join(officeId, bia, { at: now() });
      expect(await accept(bia)).toEqual(NO_LONGER_VALID);
      expect(await ask(ana, ids.caio)).toMatchObject({ status: 200 });
    });

    it('a third one who leaves changes nothing of it', async () => {
      await ask(ana, ids.bia);
      await remove(ana, ids.caio);

      expect(await accept(bia)).toEqual(DONE);
    });

    it('the notice that somebody declined goes with them too', async () => {
      await ask(ana, ids.bia);
      await decline(bia);
      expect(await officeRow()).toHaveProperty('ownerRequest.declinedAt');

      await remove(ana, ids.bia);

      expect(await officeRow()).not.toHaveProperty('ownerRequest');
    });
  });

  describe('who may', () => {
    const calls = {
      'POST /api/office/owner-request': (who: TestAccount) => ask(who, ids.caio),
      'DELETE /api/office/owner-request': cancel,
      'POST /api/office/owner-request/dismiss': dismiss,
      'POST /api/office/owner-request/accept': accept,
      'POST /api/office/owner-request/decline': decline,
    } as const;
    const OWNERS = Object.values(calls).slice(0, 3);

    it('BR-011-05: a member who crafts a request of the owner is told only the owner may', async () => {
      await ask(ana, ids.bia);
      const before = await officeRow();

      for (const who of [bia, caio]) {
        for (const call of OWNERS) {
          expect(await call(who)).toEqual(refused(403, 'OFFICE_OWNER_REQUIRED'));
        }
      }
      for (const id of [ids.bia, ids.ana, RANDOM_ID, 'nope']) {
        expect(await ask(bia, id)).toEqual(refused(403, 'OFFICE_OWNER_REQUIRED'));
      }
      // The owner accepts nothing for the colleague.
      for (const call of [accept, decline]) expect(await call(ana)).toEqual(NO_LONGER_VALID);
      expect(await officeRow()).toEqual({ ...before, memberChangeCount: 1 });
    });

    it('an account with no office, and an admin, are FORBIDDEN', async () => {
      const [nobody, admin] = [await account(), await account()];
      await app.makeAdmin(admin);

      for (const who of [nobody, admin]) {
        for (const call of Object.values(calls)) {
          expect(await call(who)).toEqual(refused(403, 'FORBIDDEN'));
        }
      }
    });

    it('SC-07: signed out is UNAUTHENTICATED; BR-001-04: an unconfirmed e-mail is refused', async () => {
      const server = app.harness.app.getHttpServer() as Parameters<typeof request>[0];
      for (const route of Object.keys(calls)) {
        const [method, path] = route.split(' ') as ['POST' | 'DELETE', string];
        const call = request(server)[method === 'POST' ? 'post' : 'delete'](path);
        expect(await answerOf(call)).toEqual(refused(401, 'UNAUTHENTICATED'));
      }
      await setUser(ana, { emailVerified: false });
      for (const call of Object.values(calls)) {
        expect(await call(ana)).toEqual(refused(403, 'EMAIL_VERIFICATION_REQUIRED'));
      }
    });

    it('BR-010-05: while a new version of the terms waits, asking and cancelling work; the rest does not', async () => {
      await connection.collection('consents').deleteMany({
        userId: { $in: [ana, bia].map(({ id }) => oid(id)) },
      });
      const waits = { status: 403, body: { code: 'TERMS_ACCEPTANCE_REQUIRED' } };

      expect(await ask(ana, ids.bia)).toMatchObject({ status: 200 });
      expect(await accept(bia)).toMatchObject(waits);
      expect(await decline(bia)).toMatchObject(waits);
      expect(await dismiss(ana)).toMatchObject(waits);
      expect(await cancel(ana)).toEqual(DONE);
    });

    it('AR-33: every route is documented with the codes it can answer', () => {
      const { paths } = createOpenApiDocument(app.harness.app);
      const responses = (route: string) => {
        const [method, path] = route.split(' ') as [string, string];
        return paths[path]?.[method.toLowerCase() as 'post']?.responses ?? {};
      };
      const text = (route: string, status: string) => JSON.stringify(responses(route)[status]);

      for (const route of Object.keys(calls)) {
        for (const status of ['401', '429']) {
          expect(responses(route), route).toHaveProperty(status);
        }
      }
      const [asking, cancelling, dismissing, accepting, declining] = Object.keys(calls) as [
        string,
        string,
        string,
        string,
        string,
      ];
      expect(responses(asking)).toMatchObject({ 200: {}, 400: {} });
      expect(text(asking, '404')).toContain('OFFICE_MEMBER_NOT_FOUND');
      expect(text(asking, '409')).toContain('OFFICE_HANDOVER_TARGET_INACTIVE');
      expect(text(asking, '409')).toContain('OFFICE_HANDOVER_REQUEST_OPEN');
      expect(text(asking, '429')).toContain('OFFICE_HANDOVER_EMAIL_LIMITED');
      // Every code of each 403, and no other.
      const everybody = ['EMAIL_VERIFICATION_REQUIRED', 'FORBIDDEN'];
      const [ownerOnly, terms] = ['OFFICE_OWNER_REQUIRED', 'TERMS_ACCEPTANCE_REQUIRED'];
      for (const [route, codes] of [
        [asking, [...everybody, ownerOnly]],
        [cancelling, [...everybody, ownerOnly]],
        [dismissing, [...everybody, ownerOnly, terms]],
        [accepting, [...everybody, terms]],
        [declining, [...everybody, terms]],
      ] as const) {
        expect(
          (text(route, '403').match(/[A-Z]+(?:_[A-Z]+)+|FORBIDDEN/g) ?? []).sort(),
          route,
        ).toEqual([...codes].sort());
      }
      for (const route of [cancelling, accepting, declining]) {
        expect(responses(route)).toHaveProperty('204');
        expect(text(route, '404')).toContain('OFFICE_HANDOVER_REQUEST_NOT_FOUND');
      }
      expect(responses(dismissing)).toHaveProperty('204');
    });
  });
});
