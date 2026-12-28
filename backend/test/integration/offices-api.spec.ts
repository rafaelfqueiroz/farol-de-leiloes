// SPEC-011 BR-011-05, BR-011-07, BR-011-12, BR-011-14, BR-011-38, BR-010-05: GET /api/office and
// GET /api/office/members through the real API, with the REAL membership source (production still
// binds the default that knows none). Every name and address is fake (TS-27).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import request from 'supertest';
import { createOpenApiDocument } from '../../src/openapi.js';
import { answerOf, type TestAccount } from '../isolation/support/isolation-app.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { useTestDatabase } from '../support/test-database.js';
import type { FakeOfficePlan } from '../fakes/fake-access-sources.js';

const JAN = new Date('2099-01-10T12:00:00.000Z');
const FEB = new Date('2099-02-10T12:00:00.000Z');
const MAR = new Date('2099-03-10T12:00:00.000Z');
const PLAN: FakeOfficePlan = {
  advisorPlanActive: true,
  readOnly: false,
  entitlements: ['advisor'],
};
const FORBIDDEN = { status: 403, body: { code: 'FORBIDDEN', context: {} } };
const ROUTES = ['/api/office', '/api/office/members'] as const;

interface Page {
  items: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
}

describe('SPEC-011: the office and its members', () => {
  const db = useTestDatabase();
  let app: OfficesApp;
  let connection: Connection;
  let counter = 0;

  const account = (name?: string): Promise<TestAccount> => app.signUp(`o${(counter += 1)}`, name);
  const setUser = (who: TestAccount, set: Record<string, unknown>) =>
    connection.collection('users').updateOne({ _id: new Types.ObjectId(who.id) }, { $set: set });
  const officeOf = async (who: TestAccount) =>
    (await app.as(who).get('/api/office').expect(200)).body as Record<string, unknown>;
  const membersOf = async (who: TestAccount, query = '') =>
    (await app.as(who).get(`/api/office/members${query}`).expect(200)).body as Page;

  beforeAll(async () => {
    app = await createOfficesApp(db, { TERMS_ENFORCEMENT_ENABLED: 'true' });
    connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
  });

  afterAll(async () => {
    await app.close();
  });

  describe('an office with an owner and two members', () => {
    let ana: TestAccount;
    let bia: TestAccount;
    let caio: TestAccount;
    let officeId: string;
    let ids: Record<'ana' | 'bia' | 'caio', string>;

    beforeAll(async () => {
      [ana, bia, caio] = [
        await account('Ana Titular'),
        await account('Bia Colega'),
        await account('Caio Colega'),
      ];
      officeId = await app.offices.create('Azul Assessoria', ana, JAN);
      const owner = await app.offices.store.activeMembershipOf(ana.id);
      ids = {
        ana: owner?.id ?? '',
        bia: (await app.offices.join(officeId, bia, { at: MAR })).id,
        caio: (await app.offices.join(officeId, caio, { at: FEB })).id,
      };
      app.sources.plans = { [officeId]: PLAN };
    });

    it('GET /api/office: exactly the id, the name, my role, since when, the owner’s name, and no lapse', async () => {
      expect(await officeOf(ana)).toEqual({
        id: officeId,
        name: 'Azul Assessoria',
        role: 'owner',
        memberSince: JAN.toISOString(),
        ownerName: 'Ana Titular',
        ownerRequest: null,
        planLapsed: false,
        readOnlyAt: null,
      });
      expect(await officeOf(bia)).toEqual({
        id: officeId,
        name: 'Azul Assessoria',
        role: 'member',
        memberSince: MAR.toISOString(),
        ownerName: 'Ana Titular',
        ownerRequest: null,
        planLapsed: false,
        readOnlyAt: null,
      });
    });

    it('BR-011-14: a member sees everybody by membership id, the owner first, and no account id', async () => {
      const page = await membersOf(bia);

      expect(page).toEqual({
        items: [
          {
            id: ids.ana,
            name: 'Ana Titular',
            email: ana.email,
            role: 'owner',
            memberSince: JAN.toISOString(),
            isCaller: false,
          },
          {
            id: ids.caio,
            name: 'Caio Colega',
            email: caio.email,
            role: 'member',
            memberSince: FEB.toISOString(),
            isCaller: false,
          },
          {
            id: ids.bia,
            name: 'Bia Colega',
            email: bia.email,
            role: 'member',
            memberSince: MAR.toISOString(),
            isCaller: true,
          },
        ],
        total: 3,
        page: 1,
        pageSize: 20,
      });
      for (const who of [ana, bia, caio]) expect(JSON.stringify(page)).not.toContain(who.id);
    });

    it('BR-011-14: only the owner is told that an account is deactivated', async () => {
      await setUser(caio, { status: 'deactivated' });
      try {
        const seenByOwner = await membersOf(ana);
        const seenByMember = await membersOf(bia);

        expect(seenByOwner.items.map((item) => [item['id'], item['accountDeactivated']])).toEqual([
          [ids.ana, false],
          [ids.caio, true],
          [ids.bia, false],
        ]);
        // Listed all the same (BR-009-16), with nothing that tells it.
        expect(seenByMember.items.map((item) => item['id'])).toEqual([ids.ana, ids.caio, ids.bia]);
        for (const item of seenByMember.items)
          expect(item).not.toHaveProperty('accountDeactivated');
        expect(JSON.stringify(seenByMember)).not.toContain('eactivated');
      } finally {
        await setUser(caio, { status: 'active' });
      }
    });

    it('a closed account is never listed, counted or named as the owner', async () => {
      await setUser(ana, { status: 'closed' });
      try {
        const page = await membersOf(bia);

        expect(page.items.map((item) => item['id'])).toEqual([ids.caio, ids.bia]);
        expect(page.total).toBe(2);
        expect(await officeOf(bia)).toMatchObject({ ownerName: null });
      } finally {
        await setUser(ana, { status: 'active' });
      }
    });

    it('AR-35: pages the list, and refuses a page or a field it does not know', async () => {
      const second = await membersOf(bia, '?page=2&pageSize=2');

      expect(second).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(second.items.map((item) => item['id'])).toEqual([ids.bia]);
      await app.as(bia).get('/api/office/members?pageSize=101').expect(400);
      await app.as(bia).get(`/api/office/members?officeId=${officeId}`).expect(400);
    });

    it.each([
      ['in its grace period', false, new Date('2099-01-20T12:00:00.000Z')],
      ['read-only by now', true, new Date('2099-01-05T12:00:00.000Z')],
    ])(
      'BR-012-28: a lapsed plan, %s: every member is told so, with the date the office is read-only from, and nothing of the plan',
      async (_label, readOnly, readOnlyAt) => {
        app.sources.plans = { [officeId]: { ...PLAN, lapsed: true, readOnly, readOnlyAt } };
        try {
          for (const [who, role, since] of [
            [ana, 'owner', JAN],
            [bia, 'member', MAR],
          ] as const) {
            // Exactly this: no plan, price, limit, status, charge or instant of the lapse.
            expect(await officeOf(who)).toEqual({
              id: officeId,
              name: 'Azul Assessoria',
              role,
              memberSince: since.toISOString(),
              ownerName: 'Ana Titular',
              ownerRequest: null,
              planLapsed: true,
              readOnlyAt: readOnlyAt.toISOString(),
            });
          }
        } finally {
          app.sources.plans = { [officeId]: PLAN };
        }
      },
    );

    it('BR-002-30: an office whose plan is not known is told as lapsed, with no date', async () => {
      app.sources.plans = {};
      try {
        expect(await officeOf(bia)).toMatchObject({ planLapsed: true, readOnlyAt: null });
      } finally {
        app.sources.plans = { [officeId]: PLAN };
      }
    });

    it('BR-011-05: GET /api/auth/me tells each one their role in the office', async () => {
      const roleOf = async (who: TestAccount) =>
        ((await app.as(who).get('/api/auth/me').expect(200)).body as { officeRole: unknown })
          .officeRole;

      expect(await roleOf(ana)).toBe('owner');
      expect(await roleOf(bia)).toBe('member');
      expect(await roleOf(await account())).toBeNull();
    });

    it('BR-011-38: a read-only office answers both routes, to the owner and to a member', async () => {
      app.sources.plans = { [officeId]: { ...PLAN, readOnly: true } };
      try {
        expect(await officeOf(bia)).toMatchObject({ id: officeId, role: 'member' });
        expect((await membersOf(ana)).total).toBe(3);
      } finally {
        app.sources.plans = { [officeId]: PLAN };
      }
    });

    it('BR-010-05: both answer while a new version of the terms waits, when other routes do not', async () => {
      const userId = new Types.ObjectId(bia.id);
      const kept = await connection.collection('consents').find({ userId }).toArray();
      expect(kept.length).toBeGreaterThan(0);
      await connection.collection('consents').deleteMany({ userId });
      try {
        // The control: the guard is on, and this account is held by it.
        expect(
          await answerOf(app.as(bia).post('/api/auth/change-password').send({})),
        ).toMatchObject({ status: 403, body: { code: 'TERMS_ACCEPTANCE_REQUIRED' } });
        for (const route of ROUTES) await app.as(bia).get(route).expect(200);
      } finally {
        await connection.collection('consents').insertMany(kept);
      }
    });

    it('BR-001-04: an unconfirmed e-mail is refused', async () => {
      await setUser(bia, { emailVerified: false });
      try {
        for (const route of ROUTES) {
          expect(await answerOf(app.as(bia).get(route))).toMatchObject({
            status: 403,
            body: { code: 'EMAIL_VERIFICATION_REQUIRED' },
          });
        }
      } finally {
        await setUser(bia, { emailVerified: true });
      }
    });

    it('SC-07: signed out is UNAUTHENTICATED', async () => {
      const server = app.harness.app.getHttpServer() as Parameters<typeof request>[0];
      for (const route of ROUTES) {
        expect(await answerOf(request(server).get(route))).toMatchObject({
          status: 401,
          body: { code: 'UNAUTHENTICATED' },
        });
      }
    });
  });

  it('an account with no office, and an admin, are FORBIDDEN', async () => {
    const [nobody, admin] = [await account(), await account()];
    await app.makeAdmin(admin);

    for (const who of [nobody, admin]) {
      for (const route of ROUTES) expect(await answerOf(app.as(who).get(route))).toEqual(FORBIDDEN);
    }
  });

  it('BR-011-12, BR-002-15: a member whose membership ended is refused on the next request, same session', async () => {
    const [ana, bia] = [await account(), await account()];
    const officeId = await app.offices.create('Verde Assessoria', ana);
    await app.offices.join(officeId, bia);
    expect(await officeOf(bia)).toMatchObject({ id: officeId });

    await app.offices.end(bia);

    for (const route of ROUTES) expect(await answerOf(app.as(bia).get(route))).toEqual(FORBIDDEN);
    expect((await membersOf(ana)).total).toBe(1);
    // Not signed out: only the office is gone (BR-011-13).
    await app.as(bia).get('/api/auth/me').expect(200);
  });

  it('BR-011-07: whoever returns is a member since they came back', async () => {
    const [ana, bia] = [await account(), await account()];
    const officeId = await app.offices.create('Lilás Assessoria', ana, JAN);
    await app.offices.join(officeId, bia, { at: JAN });
    await app.offices.end(bia, FEB);
    await app.offices.join(officeId, bia, { at: MAR });

    expect(await officeOf(bia)).toMatchObject({ memberSince: MAR.toISOString() });
  });

  it('AR-33: the OpenAPI document has both routes, and the owner-only field is optional in it', () => {
    const document = createOpenApiDocument(app.harness.app);

    expect(document.paths['/api/office']?.get?.responses).toHaveProperty('200');
    expect(document.paths['/api/office/members']?.get?.responses).toHaveProperty('200');
    const member = document.components?.schemas?.['OfficeMemberResponseDto'] as {
      required: string[];
      properties: Record<string, unknown>;
    };
    const office = document.components?.schemas?.['OfficeResponseDto'] as typeof member;
    expect(office.properties).toMatchObject({
      planLapsed: { type: 'boolean' },
      readOnlyAt: { type: 'string', format: 'date-time', nullable: true },
    });
    expect(member.properties).toHaveProperty('accountDeactivated');
    expect(member.required).toEqual(['id', 'name', 'email', 'role', 'memberSince', 'isCaller']);
  });
});
