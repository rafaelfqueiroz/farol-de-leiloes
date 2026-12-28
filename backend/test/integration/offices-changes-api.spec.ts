// SPEC-011 BR-011-03, BR-011-04, BR-011-05, BR-011-07, BR-011-11..13, BR-011-38, BR-011-40, BR-010-05:
// renaming the office, removing a member and leaving, through the real API with the REAL membership
// source and live sessions (production still binds the default that knows none). Every name and
// address is fake (TS-27). What happens at the same moment is in office-member-changes.spec.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import mongoose, { type Connection, Types } from 'mongoose';
import request from 'supertest';
import { FavoritesModule } from '../../src/favorites/favorites.module.js';
import { createOpenApiDocument } from '../../src/openapi.js';
import { answerOf, RANDOM_ID, type TestAccount } from '../isolation/support/isolation-app.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { useTestDatabase } from '../support/test-database.js';
import type { FakeOfficePlan } from '../fakes/fake-access-sources.js';

const JAN = new Date('2099-01-10T12:00:00.000Z');
const PLAN: FakeOfficePlan = {
  advisorPlanActive: true,
  readOnly: false,
  entitlements: ['advisor'],
};
const refused = (status: number, code: string) => ({ status, body: { code, context: {} } });
const NOT_A_MEMBER = refused(404, 'OFFICE_MEMBER_NOT_FOUND');
const DONE = { status: 204, body: {} };

describe('SPEC-011: renaming the office, removing a member and leaving', () => {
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

  const account = (name?: string): Promise<TestAccount> => app.signUp(`c${(counter += 1)}`, name);
  const setUser = (who: TestAccount, set: Record<string, unknown>) =>
    connection.collection('users').updateOne({ _id: new Types.ObjectId(who.id) }, { $set: set });
  const officeRow = () =>
    connection.collection('offices').findOne({ _id: new Types.ObjectId(officeId) });
  const rowOf = (id: string) => app.offices.memberships.findOne({ _id: new Types.ObjectId(id) });
  const setPlan = (readOnly: boolean) => {
    app.sources.plans = { [officeId]: { ...PLAN, readOnly } };
  };

  const rename = (who: TestAccount, body: object) =>
    answerOf(app.as(who).patch('/api/office').send(body));
  const remove = (who: TestAccount, id: string) =>
    answerOf(app.as(who).delete(`/api/office/members/${id}`));
  const leave = (who: TestAccount) => answerOf(app.as(who).post('/api/office/leave'));

  beforeAll(async () => {
    app = await createOfficesApp(db, { TERMS_ENFORCEMENT_ENABLED: 'true' }, [FavoritesModule]);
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
  });

  describe('PATCH /api/office', () => {
    it('BR-011-03: the owner renames it, trimmed, and gets the office as GET answers it', async () => {
      const answer = await rename(ana, { name: '  Lilás & Filhos S.A. ' });

      expect(answer).toEqual({
        status: 200,
        body: {
          id: officeId,
          name: 'Lilás & Filhos S.A.',
          role: 'owner',
          memberSince: JAN.toISOString(),
          ownerName: 'Ana Titular',
          ownerRequest: null,
          planLapsed: false,
          readOnlyAt: null,
        },
      });
      expect((await app.as(ana).get('/api/office').expect(200)).body).toEqual(answer.body);
      expect((await app.as(bia).get('/api/office').expect(200)).body).toMatchObject({
        name: 'Lilás & Filhos S.A.',
      });
    });

    it('BR-011-07: records who, by membership, and when; never the old name nor an account', async () => {
      const first = app.harness.clock.now();
      await rename(ana, { name: 'Verde Assessoria' });
      app.harness.clock.advance(60_000);
      await rename(ana, { name: 'Rosa Assessoria' });

      const row = await officeRow();
      const by = new Types.ObjectId(ids.ana);
      expect(row?.['renames']).toEqual([
        { by, at: first },
        { by, at: new Date(first.getTime() + 60_000) },
      ]);
      expect(JSON.stringify(row)).not.toMatch(/Azul|Verde/);
      expect(JSON.stringify(row)).not.toContain(ana.id);
    });

    it('the same name again changes and records nothing', async () => {
      const before = await officeRow();

      expect(await rename(ana, { name: ' Azul Assessoria ' })).toMatchObject({
        status: 200,
        body: { name: 'Azul Assessoria' },
      });

      expect(await officeRow()).toEqual(before);
    });

    it.each([
      ['no name', {}],
      ['a name that is no text', { name: 7 }],
      ['nothing to read', { name: '  \u200B ' }],
      ['81 characters', { name: 'a'.repeat(81) }],
      ['two lines', { name: 'Azul\nAssessoria' }],
      ['a link', { name: 'Azul site.com' }],
      ['a phone number', { name: 'Azul (84) 90000-0000' }],
    ])('refuses %s, and names the field', async (_label, body) => {
      expect(await rename(ana, body)).toEqual({
        status: 400,
        body: { code: 'VALIDATION_FAILED', context: { fields: ['name'] } },
      });
      expect(await officeRow()).toMatchObject({ name: 'Azul Assessoria', renames: [] });
    });

    it.each(['officeId', 'ownerId', 'renames', 'memberChangeCount', 'subscriptionRef'])(
      'SC-10: refuses a body that also has %s',
      async (field) => {
        expect(await rename(ana, { name: 'Verde', [field]: 'x' })).toEqual({
          status: 400,
          body: { code: 'VALIDATION_FAILED', context: { fields: [field] } },
        });
        expect(await officeRow()).toMatchObject({ name: 'Azul Assessoria', renames: [] });
      },
    );

    it('the history of renames only grows on disk: no read of the office asks for it', async () => {
      await rename(ana, { name: 'Verde Assessoria' });
      const projections: unknown[] = [];
      mongoose.set('debug', (collection: string, method: string, ...args: unknown[]) => {
        if (
          collection === 'offices' &&
          method.startsWith('find') &&
          method !== 'findOneAndUpdate'
        ) {
          projections.push((args[1] as { projection?: unknown } | undefined)?.projection);
        }
      });
      try {
        await app.as(bia).get('/api/office').expect(200);
        await rename(ana, { name: 'Rosa Assessoria' });
        expect(await app.offices.repository.namesAcrossOwners([officeId])).toEqual(
          new Map([[officeId, 'Rosa Assessoria']]),
        );
      } finally {
        mongoose.set('debug', false);
      }

      const page = { name: 1, ownerRequest: 1 };
      // The GET, the rename's own look at the name, the answer of the rename, and the names.
      expect(projections).toEqual([page, { name: 1 }, page, { name: 1 }]);
    });

    it('BR-011-38: a read-only office keeps its name, also for the name it has', async () => {
      setPlan(true);
      const before = await officeRow();

      for (const name of ['Verde Assessoria', 'Azul Assessoria']) {
        expect(await rename(ana, { name })).toEqual(refused(403, 'OFFICE_READ_ONLY'));
      }
      expect(await officeRow()).toEqual(before);
    });
  });

  describe('DELETE /api/office/members/:id', () => {
    it('BR-011-11, BR-011-07: ends the membership and says when, how and by whom; the rest of the row stays', async () => {
      const before = await rowOf(ids.bia);
      const at = app.harness.clock.now();

      expect(await remove(ana, ids.bia)).toEqual(DONE);

      const after = await rowOf(ids.bia);
      expect(after).toEqual({
        ...before,
        status: 'ended',
        periods: [
          { joinedAt: JAN, endedAt: at, endedBy: new Types.ObjectId(ids.ana), endedHow: 'removed' },
        ],
        updatedAt: after?.['updatedAt'],
      });
      expect(await rowOf(ids.caio)).toMatchObject({ status: 'active' });
      expect(await officeRow()).toMatchObject({ memberChangeCount: 1 });
      const { body } = await app.as(ana).get('/api/office/members').expect(200);
      expect((body as { items: { id: string }[] }).items.map(({ id }) => id)).toEqual([
        ids.ana,
        ids.caio,
      ]);
    });

    it('BR-011-12, BR-011-13, BR-011-04: refused from the next request on, still signed in, and free to join another office', async () => {
      await app.as(bia).get('/api/office').expect(200);
      await remove(ana, ids.bia);

      for (const path of ['/api/office', '/api/office/members']) {
        expect(await answerOf(app.as(bia).get(path))).toEqual(refused(403, 'FORBIDDEN'));
      }
      await app.as(bia).get('/api/auth/me').expect(200);
      await app.as(bia).get('/api/favorites').expect(200);

      const other = await app.offices.create('Verde Assessoria', await account());
      await app.offices.join(other, bia);
      expect((await app.as(bia).get('/api/office').expect(200)).body).toMatchObject({ id: other });
    });

    it('BR-011-07: the whole circle: removed, back with the same id and code, and removed again', async () => {
      const code = (await rowOf(ids.bia))?.['code'] as string;
      const removedAt = app.harness.clock.now();
      await remove(ana, ids.bia);
      app.harness.clock.advance(60_000);
      const backAt = app.harness.clock.now();

      const back = await app.offices.join(officeId, bia, { at: backAt });

      expect(back).toMatchObject({ id: ids.bia, code, active: true, since: backAt });
      expect((await app.as(bia).get('/api/office').expect(200)).body).toMatchObject({
        id: officeId,
        memberSince: backAt.toISOString(),
      });
      app.harness.clock.advance(60_000);
      const againAt = app.harness.clock.now();
      expect(await remove(ana, ids.bia)).toEqual(DONE);
      const by = new Types.ObjectId(ids.ana);
      // The first stay is as it was: only the open one ended.
      expect((await rowOf(ids.bia))?.['periods']).toEqual([
        { joinedAt: JAN, endedAt: removedAt, endedBy: by, endedHow: 'removed' },
        { joinedAt: backAt, endedAt: againAt, endedBy: by, endedHow: 'removed' },
      ]);
    });

    it('BR-002-12: a malformed, missing or already ended id is one and the same 404', async () => {
      await remove(ana, ids.caio);
      const before = await officeRow();

      for (const id of ['nope', '%24ne', RANDOM_ID, bia.id, ids.caio]) {
        expect(await remove(ana, id)).toEqual(NOT_A_MEMBER);
      }
      expect(await officeRow()).toEqual(before);
    });

    it('removes a colleague whose account is deactivated, and an id in capital letters', async () => {
      await setUser(bia, { status: 'deactivated' });

      expect(await remove(ana, ids.bia.toUpperCase())).toEqual(DONE);

      expect(await rowOf(ids.bia)).toMatchObject({ status: 'ended' });
    });

    it('BR-011-11, BR-011-40: the owner’s own row is refused as leaving is', async () => {
      for (const id of [ids.ana, ids.ana.toUpperCase()]) {
        expect(await remove(ana, id)).toEqual(refused(409, 'OFFICE_HANDOVER_REQUIRED'));
      }
      await remove(ana, ids.bia);
      await remove(ana, ids.caio);
      expect(await remove(ana, ids.ana)).toEqual(refused(409, 'OFFICE_LAST_MEMBER'));
      expect(await rowOf(ids.ana)).toMatchObject({ status: 'active', role: 'owner' });
    });
  });

  describe('POST /api/office/leave', () => {
    it('BR-011-11, BR-011-07: a member leaves by themselves, and is refused from the next request on', async () => {
      const at = app.harness.clock.now();

      expect(await leave(bia)).toEqual(DONE);

      expect(await rowOf(ids.bia)).toMatchObject({
        userId: new Types.ObjectId(bia.id),
        status: 'ended',
        periods: [
          { joinedAt: JAN, endedAt: at, endedBy: new Types.ObjectId(ids.bia), endedHow: 'left' },
        ],
      });
      expect(await officeRow()).toMatchObject({ memberChangeCount: 1 });
      expect(await leave(bia)).toEqual(refused(403, 'FORBIDDEN'));
      await app.as(bia).get('/api/favorites').expect(200);
    });

    it('BR-011-40: the owner cannot while a colleague is there, a deactivated one included', async () => {
      await remove(ana, ids.caio);
      expect(await leave(ana)).toEqual(refused(409, 'OFFICE_HANDOVER_REQUIRED'));
      await setUser(bia, { status: 'deactivated' });
      expect(await leave(ana)).toEqual(refused(409, 'OFFICE_HANDOVER_REQUIRED'));
      expect(await rowOf(ids.ana)).toMatchObject({ status: 'active', role: 'owner' });
    });

    it('BR-011-11: the last member cannot, and a closed account does not count as another', async () => {
      await remove(ana, ids.caio);
      await setUser(bia, { status: 'closed' });
      expect(await leave(ana)).toEqual(refused(409, 'OFFICE_LAST_MEMBER'));

      await remove(ana, ids.bia);
      expect(await leave(ana)).toEqual(refused(409, 'OFFICE_LAST_MEMBER'));
      expect(await rowOf(ids.ana)).toMatchObject({ status: 'active', role: 'owner' });
    });
  });

  describe('who may', () => {
    const calls = {
      'PATCH /api/office': (who: TestAccount) => rename(who, { name: 'Tomado' }),
      'DELETE /api/office/members/{id}': (who: TestAccount) => remove(who, ids.caio),
      'POST /api/office/leave': leave,
    } as const;
    const untouched = async (): Promise<void> => {
      expect(await officeRow()).toMatchObject({ name: 'Azul Assessoria', memberChangeCount: 0 });
      expect(
        await app.offices.memberships.countDocuments({
          ownerId: new Types.ObjectId(officeId),
          status: 'active',
        }),
      ).toBe(3);
    };

    it('BR-011-05: a member who crafts a request of the owner is told only the owner may', async () => {
      const ownerOnly = refused(403, 'OFFICE_OWNER_REQUIRED');

      expect(await calls['PATCH /api/office'](bia)).toEqual(ownerOnly);
      // Another member, themselves, the owner, nobody: the same refusal, which tells nothing.
      for (const id of [ids.caio, ids.bia, ids.ana, RANDOM_ID, 'nope']) {
        expect(await remove(bia, id)).toEqual(ownerOnly);
      }
      await untouched();
    });

    it('an account with no office, and an admin, are FORBIDDEN', async () => {
      const [nobody, admin] = [await account(), await account()];
      await app.makeAdmin(admin);

      for (const who of [nobody, admin]) {
        for (const call of Object.values(calls)) {
          expect(await call(who)).toEqual(refused(403, 'FORBIDDEN'));
        }
      }
      await untouched();
    });

    it('SC-07: signed out is UNAUTHENTICATED', async () => {
      const server = app.harness.app.getHttpServer() as Parameters<typeof request>[0];
      for (const call of [
        request(server).patch('/api/office').send({ name: 'Tomado' }),
        request(server).delete(`/api/office/members/${ids.caio}`),
        request(server).post('/api/office/leave'),
      ]) {
        expect(await answerOf(call)).toEqual(refused(401, 'UNAUTHENTICATED'));
      }
      await untouched();
    });

    it('BR-001-04: an unconfirmed e-mail is refused', async () => {
      await setUser(ana, { emailVerified: false });

      for (const call of Object.values(calls)) {
        expect(await call(ana)).toEqual(refused(403, 'EMAIL_VERIFICATION_REQUIRED'));
      }
      await untouched();
    });

    it('BR-011-38: in a read-only office the owner still removes and a member still leaves', async () => {
      setPlan(true);

      expect(await remove(ana, ids.caio)).toEqual(DONE);
      expect(await leave(bia)).toEqual(DONE);
      expect(await officeRow()).toMatchObject({ name: 'Azul Assessoria', memberChangeCount: 2 });
    });

    it('BR-010-05: while a new version of the terms waits, removing works; renaming and leaving do not', async () => {
      await connection.collection('consents').deleteMany({
        userId: { $in: [ana, bia].map(({ id }) => new Types.ObjectId(id)) },
      });

      for (const answer of [await rename(ana, { name: 'Verde' }), await leave(bia)]) {
        expect(answer).toMatchObject({
          status: 403,
          body: { code: 'TERMS_ACCEPTANCE_REQUIRED' },
        });
      }
      await untouched();
      expect(await remove(ana, ids.caio)).toEqual(DONE);
    });

    // The routes about the ownership are in office-ownership-api.spec.ts.
    it('AR-33: every other route of the office and its people is documented, and is one of these', () => {
      const { paths } = createOpenApiDocument(app.harness.app);
      const documented = Object.entries(paths)
        .filter(([path]) => path === '/api/office' || path.startsWith('/api/office/'))
        .filter(([path]) => !path.startsWith('/api/office/owner-request'))
        .flatMap(([path, item]) =>
          Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`),
        );

      expect(documented.sort()).toEqual(
        [...Object.keys(calls), 'GET /api/office', 'GET /api/office/members'].sort(),
      );
      // BR-001-04: a route that describes its own 403 replaces the controller's, and must still say this.
      for (const path of documented) {
        const [method, route] = path.split(' ') as [string, string];
        const operation = paths[route]?.[method.toLowerCase() as 'get'];
        expect(operation?.responses['403'], path).toMatchObject({
          description: expect.stringContaining('EMAIL_VERIFICATION_REQUIRED') as string,
        });
      }
      expect(paths['/api/office']?.patch?.responses).toMatchObject({ 200: {}, 429: {} });
      expect(paths['/api/office/members/{id}']?.delete?.responses).toMatchObject({
        204: {},
        404: {},
        409: {},
        429: {},
      });
      expect(paths['/api/office/leave']?.post?.responses).toMatchObject({
        204: {},
        409: {},
        429: {},
      });
    });
  });
});
