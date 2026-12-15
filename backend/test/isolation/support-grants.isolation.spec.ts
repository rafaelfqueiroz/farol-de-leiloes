// SPEC-002 BR-002-23..BR-002-27 / DL-002-04: the admin's only path to client data, a support access
// grant, proven through HTTP on the PROBE collection (support/probe.module.ts:
// ProbeAdminGrantController, the template of SPEC-009/016/021's admin grant routes). The real
// SupportGrantService, GrantReadLogger, AccessContextFactory, repositories and MongoDB indexes (built
// by migration 0005, as a deploy does, AR-29); the relationships and SPEC-009's support requests
// are fakes the spec drives (TS-03).
//
// Two proofs are at the repository level, because no route may exist for them: that the grant's
// view writes nothing (BR-002-25; grant routes have no write handlers), and that it reads none of
// the requester's OWN data — favorites, saved filters, reminders (BR-002-02, BR-002-23). The view
// is obtained as a route would use it, through GrantReadLogger (test/support/grant-view.ts).
//
// The cast: offices A and B share investor X (self-advised too); `memberA` is a member of A. Each
// test opens its grants on fresh support requests, so one test's ended grant never affects another.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { type Connection, type Model, Types } from 'mongoose';
import { type AccessContext, AccessContextFactory } from '../../src/access/access-context.js';
import type { OfficePlanState } from '../../src/access/sources/office-plan.source.js';
import { GrantReadLogger } from '../../src/admin-access/grant-read-logger.js';
import {
  type AdminAccessLogDocument,
  AdminAccessLogEntity,
} from '../../src/admin-access/schemas/admin-access-log.schema.js';
import {
  type SupportAccessGrantDocument,
  SupportAccessGrantEntity,
} from '../../src/admin-access/schemas/support-access-grant.schema.js';
import { SupportGrantService } from '../../src/admin-access/support-grant.service.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { DomainError } from '../../src/common/errors/domain-error.js';
import { FavoritesModule } from '../../src/favorites/favorites.module.js';
import { FavoritesRepository } from '../../src/favorites/favorites.repository.js';
import { adminAccessIndexes } from '../../src/migrations/0005-admin-access-indexes.migration.js';
import { RemindersModule } from '../../src/reminders/reminders.module.js';
import { RemindersRepository } from '../../src/reminders/reminders.repository.js';
import { SavedFiltersModule } from '../../src/saved-filters/saved-filters.module.js';
import { SavedFilterAlertsRepository } from '../../src/saved-filters/saved-filter-alerts.repository.js';
import { SavedFiltersRepository } from '../../src/saved-filters/saved-filters.repository.js';
import { SavedFiltersService } from '../../src/saved-filters/saved-filters.service.js';
import { DAY, MINUTE } from '../fakes/fake-clock.js';
import { grantViewOf } from '../support/grant-view.js';
import { spyOnLogger } from '../support/logger-spy.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  type Answer,
  answerOf,
  createIsolationApp,
  type IsolationApp,
  RANDOM_ID,
  type TestAccount,
} from './support/isolation-app.js';
import {
  PROBE_ENTITLEMENT,
  ProbeAdminModule,
  ProbeModule,
  type ProbeAnswer,
  ProbeRepository,
} from './support/probe.module.js';

const OFFICE_A = '64b7f00000000000000a0a0a';
const OFFICE_B = '64b7f00000000000000b0b0b';
const WRITABLE: OfficePlanState = {
  advisorPlanActive: true,
  readOnly: false,
  entitlements: [PROBE_ENTITLEMENT],
};

const NOT_FOUND: Answer = { status: 404, body: { code: 'NOT_FOUND', context: {} } };
const AUCTION_CODE = 'GRANT001';
const AUCTION_START = '2099-02-01T13:00:00.000Z'; // after the harness clock's 2099-01-15
const FAULT: Answer = { status: 500, body: { code: 'INTERNAL_ERROR', context: {} } };

interface OpenedGrantBody {
  id: string;
  supportRequestId: string;
  openedAt: string;
  expiresAt: string;
}

describe('support access grants through the API (SPEC-002 BR-002-23..BR-002-27)', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let grants: Model<SupportAccessGrantDocument>;
  let logs: Model<AdminAccessLogDocument>;
  let connection: Connection;
  const ids: Record<string, string> = {};
  let memberA: TestAccount;
  let memberB: TestAccount;
  let investorX: TestAccount;
  let admin: TestAccount;
  let otherAdmin: TestAccount;

  const idOf = (name: string) => ids[name] ?? '';
  const xLinksActive = () => ({
    clientLinks: [
      { officeId: OFFICE_A, status: 'active' as const },
      { officeId: OFFICE_B, status: 'active' as const },
    ],
    selfAdvised: true,
    selfAdvisedEntitlements: [PROBE_ENTITLEMENT],
  });

  /** A new support request of `requester` in SPEC-009's (fake) store. */
  function newRequest(
    requester: TestAccount,
    state: { open?: boolean; dataAccessAllowed?: boolean } = {},
  ): string {
    const id = new Types.ObjectId().toHexString();
    app.supportRequests.set(id, requester.id, state);
    return id;
  }

  const openAnswer = (account: TestAccount, supportRequestId: string) =>
    answerOf(app.as(account).post('/api/probe-admin/grants').send({ supportRequestId }));

  async function openGrant(account: TestAccount, supportRequestId: string): Promise<string> {
    const response = await app
      .as(account)
      .post('/api/probe-admin/grants')
      .send({ supportRequestId })
      .expect(201);
    return (response.body as OpenedGrantBody).id;
  }

  async function namesUnderGrant(account: TestAccount, grantId: string): Promise<string[]> {
    const response = await app
      .as(account)
      .get(`/api/probe-admin/grants/${grantId}/probes`)
      .expect(200);
    const { items, total } = response.body as { items: ProbeAnswer[]; total: number };
    expect(total).toBe(items.length);
    return items.map((item) => item.name);
  }

  const readUnderGrant = (account: TestAccount, grantId: string, id: string) =>
    answerOf(app.as(account).get(`/api/probe-admin/grants/${grantId}/probes/${id}`));

  async function seed(account: TestAccount, name: string, body: Record<string, unknown> = {}) {
    const response = await app
      .as(account)
      .post('/api/probes')
      .send({ name, ...body })
      .expect(201);
    ids[name] = (response.body as ProbeAnswer).id;
  }

  beforeAll(async () => {
    app = await createIsolationApp(db, [
      ProbeModule,
      ProbeAdminModule,
      AuctionsModule,
      FavoritesModule,
      SavedFiltersModule,
      RemindersModule,
    ]);
    const { moduleRef } = app.harness;
    connection = moduleRef.get<Connection>(getConnectionToken());
    // AR-29: the one-open-grant-per-request index the open race relies on comes from the
    // migration a deploy runs (0005), not from Mongoose's autoIndex.
    if (!connection.db) throw new Error('no database');
    await adminAccessIndexes.up(connection.db);
    grants = moduleRef.get(getModelToken(SupportAccessGrantEntity.name));
    logs = moduleRef.get(getModelToken(AdminAccessLogEntity.name));

    app.sources.plans = { [OFFICE_A]: WRITABLE, [OFFICE_B]: WRITABLE };
    [memberA, memberB, investorX, admin, otherAdmin] = await app.signUpAll(
      'member-a',
      'member-b',
      'investor-x',
      'admin',
      'other-admin',
    );
    app.sources
      .forAccount(memberA.id, { memberships: [{ officeId: OFFICE_A }] })
      .forAccount(memberB.id, { memberships: [{ officeId: OFFICE_B }] })
      .forAccount(investorX.id, xLinksActive());
    await app.makeAdmin(admin);
    await app.makeAdmin(otherAdmin);

    const forX = { investorUserId: investorX.id };
    await seed(memberA, 'a-open-x', forX);
    await seed(memberA, 'a-other');
    await seed(memberB, 'b-open-x', forX);
    await seed(memberB, 'b-secret');
    await seed(investorX, 'x-self', forX); // X's own self-advised record

    // X's OWN data (BR-002-02): a favorite, a saved filter and a reminder, through the API.
    const auctions = moduleRef.get<Model<unknown>>(getModelToken(AuctionEntity.name));
    const phase = { modality: 'ONLINE_SALES', minimumPrice: null, phaseDates: [AUCTION_START] };
    await auctions.collection.insertOne({
      code: AUCTION_CODE,
      available: true,
      phases: [phase],
      currentPhase: phase,
      // SPEC-007 BR-007-13: a reminder is for a date of a round
      rounds: [{ label: '1º Leilão', minimumPrice: null, date: new Date(AUCTION_START) }],
      updatedAt: new Date('2999-01-01T00:00:00.000Z'),
    });
    const asX = app.as(investorX);
    await asX.post('/api/favorites').send({ code: AUCTION_CODE }).expect(201);
    const filter = await asX
      .post('/api/saved-filters')
      .send({ name: 'x-filter', filters: { state: 'SP' } })
      .expect(201);
    ids['x-filter'] = (filter.body as { _id: string })._id;
    const reminder = await asX
      .post('/api/reminders')
      // 2099-02-01 13:00Z minus 12 days and 60 minutes: 2099-01-20 12:00Z (BR-007-14)
      .send({ auctionCode: AUCTION_CODE, roundLabel: '1º Leilão', leadMinutes: 12 * 1440 + 60 })
      .expect(201);
    ids['x-reminder'] = (reminder.body as { _id: string })._id;
  });

  /** The admin's context, as AccessContextGuard builds it for a request. */
  const adminContext = (): Promise<AccessContext> =>
    app.harness.moduleRef.get(AccessContextFactory).forAccount({ userId: admin.id, isAdmin: true });

  /** A validated read under the grant, as a grant route gets it from contextForRead. */
  const grantRead = async (grantId: string) =>
    app.harness.moduleRef.get(SupportGrantService).contextForRead(await adminContext(), grantId);

  afterAll(async () => {
    await app.close();
  });

  const X_VIEW = ['a-open-x', 'b-open-x', 'x-self'];
  const A_VIEW = ['a-open-x', 'a-other'];

  it('BR-002-23 / BR-002-24: an admin holding a grant is still refused on every normal client-data route', async () => {
    await openGrant(admin, newRequest(investorX));
    const as = app.as(admin);
    const before = await logs.countDocuments();

    for (const name of ['a-open-x', 'x-self', 'b-secret']) {
      expect(await answerOf(as.get(`/api/probes/${idOf(name)}`))).toEqual(NOT_FOUND);
      expect(await answerOf(as.patch(`/api/probes/${idOf(name)}`).send({ name: 'x' }))).toEqual(
        NOT_FOUND,
      );
      expect(await answerOf(as.delete(`/api/probes/${idOf(name)}`))).toEqual(NOT_FOUND);
    }
    expect((await answerOf(as.get('/api/probes'))).status).toBe(403);
    expect((await answerOf(as.get('/api/probes/as-investor'))).status).toBe(403);
    expect(await logs.countDocuments()).toBe(before); // nothing was read
  });

  it('BR-002-24: no grant without the requester’s permission, for a closed request or an admin requester — the same not-found as a nonexistent request', async () => {
    const nonexistent = await openAnswer(admin, RANDOM_ID);
    expect(nonexistent).toEqual(NOT_FOUND);

    expect(await openAnswer(admin, newRequest(investorX, { dataAccessAllowed: false }))).toEqual(
      nonexistent,
    );
    expect(await openAnswer(admin, newRequest(investorX, { open: false }))).toEqual(nonexistent);
    // BR-002-21: an admin's view is never shown, even with the permission.
    expect(await openAnswer(admin, newRequest(otherAdmin))).toEqual(nonexistent);
    expect(await openAnswer(admin, 'not-an-id')).toEqual(nonexistent);
    expect(await grants.countDocuments({ adminUserId: admin.id, status: 'open' })).toBe(1); // test 1's
  });

  it('BR-002-23: only an admin may open or use a grant', async () => {
    const request = newRequest(investorX);
    expect((await openAnswer(memberA, request)).status).toBe(403);
    const grantId = await openGrant(admin, request);
    expect(
      (await answerOf(app.as(investorX).get(`/api/probe-admin/grants/${grantId}/probes`))).status,
    ).toBe(403);
  });

  it('BR-002-25: under investor X’s grant the admin sees exactly X’s own view, nothing else', async () => {
    const grantId = await openGrant(admin, newRequest(investorX));

    const xOwn = [
      ...(await app.as(investorX).get('/api/probes/as-investor').expect(200)).body.items,
    ].map((item: ProbeAnswer) => item.name);
    expect(xOwn).toEqual(X_VIEW);
    expect(await namesUnderGrant(admin, grantId)).toEqual(X_VIEW);

    for (const name of X_VIEW) {
      const answer = await readUnderGrant(admin, grantId, idOf(name));
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({ id: idOf(name), name });
    }
    // BR-002-12: what X cannot see answers like a random id.
    const missing = await readUnderGrant(admin, grantId, RANDOM_ID);
    expect(missing).toEqual(NOT_FOUND);
    expect(await readUnderGrant(admin, grantId, idOf('a-other'))).toEqual(missing);
    expect(await readUnderGrant(admin, grantId, idOf('b-secret'))).toEqual(missing);
  });

  it('BR-002-25: grant routes have no write handlers, and the grant’s view writes nothing in any repository', async () => {
    const grantId = await openGrant(admin, newRequest(investorX));
    const as = app.as(admin);
    const base = `/api/probe-admin/grants/${grantId}/probes`;
    // ARCHITECTURE §4: no write route exists under a grant.
    for (const attempt of [
      as.post(base).send({ name: 'written by the admin' }),
      as.patch(`${base}/${idOf('x-self')}`).send({ name: 'changed' }),
      as.delete(`${base}/${idOf('x-self')}`),
    ]) {
      expect((await answerOf(attempt)).status).toBe(404);
    }

    // The view itself, as a handler would hold it inside GrantReadLogger's load.
    const { moduleRef } = app.harness;
    const view = await grantViewOf(moduleRef.get(GrantReadLogger), await grantRead(grantId));
    const probes = moduleRef.get(ProbeRepository);
    const readOnly = new DomainError('OFFICE_READ_ONLY');
    const notFound = new DomainError('NOT_FOUND');
    // Owned data: its own record says OFFICE_READ_ONLY (leaks nothing); an office's is not found.
    await expect(
      probes.create(view, { name: 'written by the admin', status: 'open' }),
    ).rejects.toEqual(readOnly);
    await expect(probes.updateById(view, idOf('x-self'), { name: 'changed' })).rejects.toEqual(
      readOnly,
    );
    await expect(probes.deleteById(view, idOf('x-self'))).rejects.toEqual(readOnly);
    await expect(probes.updateById(view, idOf('a-open-x'), { name: 'changed' })).rejects.toEqual(
      notFound,
    );
    await expect(probes.deleteById(view, idOf('b-open-x'))).rejects.toEqual(notFound);
    // The account's own data: FORBIDDEN before the database (BR-002-02, BR-002-25).
    const forbidden = new DomainError('FORBIDDEN');
    await expect(
      moduleRef.get(FavoritesRepository).removeByCode(view, AUCTION_CODE),
    ).rejects.toEqual(forbidden);
    await expect(
      moduleRef.get(SavedFiltersRepository).deleteById(view, idOf('x-filter')),
    ).rejects.toEqual(forbidden);
    await expect(
      moduleRef.get(RemindersRepository).updateById(view, idOf('x-reminder'), { description: 'x' }),
    ).rejects.toEqual(forbidden);
    // SPEC-008 BR-008-14: nor may the alert switch of X's filter be turned by the view.
    await expect(
      moduleRef.get(SavedFiltersService).setAlerts(view, idOf('x-filter'), true),
    ).rejects.toEqual(forbidden);

    expect(await namesUnderGrant(admin, grantId)).toEqual(X_VIEW);
    const kept = await app
      .as(memberA)
      .get(`/api/probes/${idOf('a-open-x')}`)
      .expect(200);
    expect(kept.body).toMatchObject({ name: 'a-open-x' });
  });

  it('BR-002-02 / BR-002-23: under X’s grant, X’s own favorites, saved filters and reminders are refused, and nothing is logged', async () => {
    const grantId = await openGrant(admin, newRequest(investorX));
    const { moduleRef } = app.harness;
    const reads = moduleRef.get(GrantReadLogger);
    const read = await grantRead(grantId);
    const favorites = moduleRef.get(FavoritesRepository);
    const filters = moduleRef.get(SavedFiltersRepository);
    const reminders = moduleRef.get(RemindersRepository);
    const alerts = moduleRef.get(SavedFilterAlertsRepository);
    const page = { page: 1, pageSize: 10 };
    const never = (): never => {
      throw new Error('nothing is read, so nothing is described');
    };
    const before = await logs.countDocuments();

    // Each read as a grant route would make it: through GrantReadLogger, with the sealed view.
    const refusals: [Promise<unknown>, string][] = [
      [reads.readMany(read, (g) => favorites.findCodes(g), never), 'NOT_FOUND'],
      [reads.readOne(read, (g) => favorites.findByCode(g, AUCTION_CODE), never), 'NOT_FOUND'],
      [reads.readMany(read, (g) => favorites.count(g).then((n) => [n]), never), 'NOT_FOUND'],
      [reads.readMany(read, (g) => filters.findPage(g, page), never), 'SAVED_FILTER_NOT_FOUND'],
      [
        reads.readOne(read, (g) => filters.findById(g, idOf('x-filter')), never),
        'SAVED_FILTER_NOT_FOUND',
      ],
      // SPEC-008: the alert baseline of X's own filter is X's own data too
      [reads.readOne(read, (g) => alerts.findOfFilter(g, idOf('x-filter')), never), 'NOT_FOUND'],
      [
        reads.readMany(read, (g) => reminders.findPopulatedPage(g, page), never),
        'REMINDER_NOT_FOUND',
      ],
      [
        reads.readOne(read, (g) => reminders.findPopulatedById(g, idOf('x-reminder')), never),
        'REMINDER_NOT_FOUND',
      ],
      [
        reads.readOne(read, (g) => reminders.findById(g, idOf('x-reminder')), never),
        'REMINDER_NOT_FOUND',
      ],
    ];
    for (const [refused, code] of refusals) {
      await expect(refused).rejects.toEqual(new DomainError(code as never));
    }
    expect(await logs.countDocuments()).toBe(before); // nothing was read, nothing logged

    // The admin's own routes, grant or not, answer the admin's own (empty) data.
    const as = app.as(admin);
    expect((await as.get('/api/favorites/codes').expect(200)).body).toEqual({ codes: [] });
    expect((await as.get('/api/saved-filters').expect(200)).body).toMatchObject({ total: 0 });
    expect((await as.get('/api/reminders').expect(200)).body).toMatchObject({ total: 0 });
    expect(
      await answerOf(as.get(`/api/reminders/${idOf('x-reminder')}`)).then((a) => a.status),
    ).toBe(404);
    // X still has all of it.
    const asX = app.as(investorX);
    expect((await asX.get('/api/favorites/codes').expect(200)).body).toEqual({
      codes: [AUCTION_CODE],
    });
    expect((await asX.get('/api/saved-filters').expect(200)).body).toMatchObject({ total: 1 });
    expect((await asX.get('/api/reminders').expect(200)).body).toMatchObject({ total: 1 });
  });

  it('BR-002-25: under a member’s grant the admin sees that office’s data and nothing of other offices', async () => {
    const grantId = await openGrant(admin, newRequest(memberA));

    expect(await namesUnderGrant(admin, grantId)).toEqual(A_VIEW);
    expect(await readUnderGrant(admin, grantId, idOf('b-secret'))).toEqual(NOT_FOUND);
    expect(await readUnderGrant(admin, grantId, idOf('x-self'))).toEqual(NOT_FOUND);
    expect((await readUnderGrant(admin, grantId, idOf('a-other'))).status).toBe(200);
  });

  it('BR-002-25 / AR-13: the grant shows the requester’s CURRENT view (an ended link is gone on the next read)', async () => {
    const grantId = await openGrant(admin, newRequest(investorX));
    app.sources.forAccount(investorX.id, {
      ...xLinksActive(),
      clientLinks: [
        { officeId: OFFICE_A, status: 'ended', endedAt: new Date('2099-01-01T00:00:00Z') },
        { officeId: OFFICE_B, status: 'active' },
      ],
    });
    try {
      expect(await namesUnderGrant(admin, grantId)).toEqual(['b-open-x', 'x-self']);
    } finally {
      app.sources.forAccount(investorX.id, xLinksActive());
    }
  });

  it('BR-002-27: each read produces exactly one log entry with admin, support request, owner, record and time', async () => {
    const supportRequestId = newRequest(investorX);
    const grantId = await openGrant(admin, supportRequestId);
    const mine = { grantId: new Types.ObjectId(grantId) };

    await readUnderGrant(admin, grantId, idOf('a-open-x'));
    const [entry, ...more] = await logs.find(mine).lean().exec();
    expect(more).toEqual([]);
    expect(entry).toMatchObject({
      adminUserId: new Types.ObjectId(admin.id),
      action: 'grant_read',
      supportRequestId: new Types.ObjectId(supportRequestId),
      owner: { type: 'office', id: new Types.ObjectId(OFFICE_A) },
      resource: { type: 'probe', id: new Types.ObjectId(idOf('a-open-x')) },
      at: app.harness.clock.now(),
    });

    // A list logs one entry per record returned; a record not found logs nothing.
    await namesUnderGrant(admin, grantId);
    await readUnderGrant(admin, grantId, idOf('b-secret'));
    const resources = (await logs.find(mine).sort({ _id: 1 }).lean().exec()).map((log) =>
      log.resource?.id.toHexString(),
    );
    expect(resources).toEqual([idOf('a-open-x'), ...X_VIEW.map(idOf)]);
    const owners = await logs.find({ ...mine, 'resource.id': new Types.ObjectId(idOf('x-self')) });
    expect(owners.map((log) => log.owner)).toEqual([
      expect.objectContaining({ type: 'self_advised', id: new Types.ObjectId(investorX.id) }),
    ]);
  });

  it('BR-002-27: a failing log insert blocks the read, and no data is returned', async () => {
    const grantId = await openGrant(admin, newRequest(investorX));
    const db = connection.db;
    if (!db) throw new Error('no database');
    await db.createCollection('adminAccessLogs').catch(() => undefined);
    // Every insert into the log now fails document validation.
    await db.command({
      collMod: 'adminAccessLogs',
      validator: { $jsonSchema: { required: ['a field no entry has'] } },
      validationLevel: 'strict',
      validationAction: 'error',
    });
    const logged = spyOnLogger();
    try {
      const before = await logs.countDocuments();
      const one = await readUnderGrant(admin, grantId, idOf('a-open-x'));
      const list = await answerOf(app.as(admin).get(`/api/probe-admin/grants/${grantId}/probes`));

      expect(one).toEqual(FAULT);
      expect(list).toEqual(FAULT);
      for (const name of X_VIEW) expect(JSON.stringify([one, list])).not.toContain(name);
      expect(await logs.countDocuments()).toBe(before);
      // The refusal is the log's failure (a fault), named without data (SC-15).
      expect(logged.loggedText()).toContain('BR-002-27: admin access log not written (121)');
      expect(logged.loggedText()).toContain('Unhandled AdminAccessLogUnavailableError');
    } finally {
      vi.restoreAllMocks();
      await db.command({ collMod: 'adminAccessLogs', validator: {}, validationLevel: 'off' });
    }
    expect((await readUnderGrant(admin, grantId, idOf('a-open-x'))).status).toBe(200);
  });

  it('BR-002-26: after the support request is closed, the next read is refused and the grant has ended', async () => {
    const supportRequestId = newRequest(investorX);
    const grantId = await openGrant(admin, supportRequestId);
    expect((await readUnderGrant(admin, grantId, idOf('x-self'))).status).toBe(200);

    app.supportRequests.update(supportRequestId, { open: false });

    expect(await readUnderGrant(admin, grantId, idOf('x-self'))).toEqual(NOT_FOUND);
    expect(await grants.findById(grantId).lean().exec()).toMatchObject({
      status: 'ended',
      endReason: 'closed',
      endedAt: app.harness.clock.now(),
    });
    // Ended for good: reopening the request does not revive the grant.
    app.supportRequests.update(supportRequestId, { open: true });
    expect(await readUnderGrant(admin, grantId, idOf('x-self'))).toEqual(NOT_FOUND);
  });

  it('BR-002-26: after the requester withdraws the permission, the next read is refused', async () => {
    const supportRequestId = newRequest(memberA);
    const grantId = await openGrant(admin, supportRequestId);
    expect(await namesUnderGrant(admin, grantId)).toEqual(A_VIEW);

    app.supportRequests.update(supportRequestId, { dataAccessAllowed: false });

    expect(await answerOf(app.as(admin).get(`/api/probe-admin/grants/${grantId}/probes`))).toEqual(
      NOT_FOUND,
    );
    expect(await grants.findById(grantId).lean().exec()).toMatchObject({
      status: 'ended',
      endReason: 'withdrawn',
    });
  });

  it('BR-002-26: SPEC-009 ending the grant (endForSupportRequest) refuses the next read', async () => {
    const supportRequestId = newRequest(investorX);
    const grantId = await openGrant(admin, supportRequestId);

    const service = app.harness.moduleRef.get(SupportGrantService);
    expect(await service.endForSupportRequest(supportRequestId, 'closed')).toBe(true);

    expect(await readUnderGrant(admin, grantId, idOf('x-self'))).toEqual(NOT_FOUND);
  });

  it('BR-002-26: a grant opened 7 days and 1 minute ago is refused even though the request is open', async () => {
    const supportRequestId = newRequest(investorX);
    const grantId = await openGrant(admin, supportRequestId);
    // The grant is moved back in time rather than the clock forward: the admin's 7-day session
    // (BR-001-18) would expire with it and hide the answer behind a 401.
    const openedAt = new Date(app.harness.clock.now().getTime() - (7 * DAY + MINUTE));
    const expiresAt = new Date(openedAt.getTime() + 7 * DAY);
    await grants.collection.updateOne(
      { _id: new Types.ObjectId(grantId) },
      { $set: { openedAt, expiresAt } },
    );

    expect(await readUnderGrant(admin, grantId, idOf('x-self'))).toEqual(NOT_FOUND);
    expect(await grants.findById(grantId).lean().exec()).toMatchObject({
      status: 'ended',
      endReason: 'expired',
      endedAt: expiresAt,
    });
    // The request is still open: a new grant may be opened on it, from now.
    const renewed = await openGrant(admin, supportRequestId);
    expect(renewed).not.toBe(grantId);
    expect((await readUnderGrant(admin, renewed, idOf('x-self'))).status).toBe(200);
  });

  it('DL-002-04: a grant is bound to its admin — another admin gets the not-found of a random grant', async () => {
    const supportRequestId = newRequest(investorX);
    const grantId = await openGrant(admin, supportRequestId);
    const as = app.as(otherAdmin);

    const random = await answerOf(as.get(`/api/probe-admin/grants/${RANDOM_ID}/probes`));
    expect(random).toEqual(NOT_FOUND);
    expect(await answerOf(as.get(`/api/probe-admin/grants/${grantId}/probes`))).toEqual(random);
    expect(await readUnderGrant(otherAdmin, grantId, idOf('x-self'))).toEqual(random);
    // Nor can it open its own on the same request while this one is open: the same not-found
    // as a nonexistent request, so it learns nothing about the grant (no oracle).
    expect(await openAnswer(otherAdmin, supportRequestId)).toEqual(
      await openAnswer(otherAdmin, RANDOM_ID),
    );
    expect(await openAnswer(otherAdmin, supportRequestId)).toEqual(NOT_FOUND);
  });

  it('BR-002-24: concurrent opens of the same request produce one grant', async () => {
    const supportRequestId = newRequest(investorX);
    // The guarantee is the migration's partial unique index, present before the first open.
    const indexes = await grants.collection.indexes();
    expect(indexes).toContainEqual(
      expect.objectContaining({
        name: 'one_open_grant_per_request',
        unique: true,
        partialFilterExpression: { status: 'open' },
      }),
    );

    const answers = await Promise.all(
      Array.from({ length: 8 }, () => openAnswer(admin, supportRequestId)),
    );

    expect(answers.map((answer) => answer.status)).toEqual(Array(8).fill(201));
    const grantIds = new Set(answers.map((answer) => (answer.body as OpenedGrantBody).id));
    expect(grantIds.size).toBe(1);
    expect(await grants.countDocuments({ supportRequestId })).toBe(1);
  });
});
