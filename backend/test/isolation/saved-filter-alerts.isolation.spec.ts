// SPEC-008 BR-008-14, BR-008-15 / SPEC-002 BR-002-02 / TS-13..TS-17: the alert baseline of a saved
// filter is the account's own data. Two accounts through the real API: A turning B's alerts on or off
// answers exactly like a random id and leaves B's baseline and switch as they were; A's own switch
// never touches B's; A deleting B's filter leaves B's baseline; an account id planted in the request
// is refused (BR-002-11). The support grant's view is refused in test/isolation/support-grants.isolation.spec.ts.
import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { getModelToken } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import { SavedFilterAlertEntity } from '../../src/saved-filters/schemas/saved-filter-alert.schema.js';
import { SavedFilterEntity } from '../../src/saved-filters/schemas/saved-filter.schema.js';
import { SavedFiltersModule } from '../../src/saved-filters/saved-filters.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  answerOf,
  createIsolationApp,
  type IsolationApp,
  RANDOM_ID,
  type TestAccount,
} from './support/isolation-app.js';
import { isolationSpecFor } from './support/isolation-spec.js';

const NOT_FOUND = { status: 404, body: { code: 'SAVED_FILTER_NOT_FOUND', context: {} } };

isolationSpecFor('SavedFilterAlertEntity', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let a: TestAccount;
  let b: TestAccount;
  let aFilterId = '';
  let bFilterId = '';
  let alerts: Model<unknown>;
  let filters: Model<unknown>;

  const baselineOf = (id: string) =>
    alerts.collection.findOne({ savedFilterId: new Types.ObjectId(id) }) as Promise<{
      userId: Types.ObjectId;
      knownCodes: string[];
    } | null>;
  const switchOf = async (id: string) =>
    (await filters.collection.findOne({ _id: new Types.ObjectId(id) }))?.['alertsEnabled'];
  const alertsOf = (account: TestAccount, id: string, enabled: boolean) =>
    app.as(account).patch(`/api/saved-filters/${id}/alerts`).send({ enabled });

  beforeAll(async () => {
    app = await createIsolationApp(db, [SavedFiltersModule]);
    const get = (name: string) => app.harness.moduleRef.get<Model<unknown>>(getModelToken(name));
    alerts = get(SavedFilterAlertEntity.name);
    filters = get(SavedFilterEntity.name);
    await waitForIndexes(filters, alerts);
    await get(AuctionEntity.name).collection.insertMany([
      {
        code: 'RN1',
        available: true,
        address: { state: 'RN', city: 'NATAL' },
        updatedAt: new Date(),
      },
      {
        code: 'SP1',
        available: true,
        address: { state: 'SP', city: 'CAMPINAS' },
        updatedAt: new Date(),
      },
    ]);
    [a, b] = await app.signUpAll('a', 'b');
    const own = async (account: TestAccount, state: string) =>
      (
        (
          await app
            .as(account)
            .post('/api/saved-filters')
            .send({ name: `Filtro ${state}`, filters: { state } })
            .expect(201)
        ).body as { _id: string }
      )._id;
    aFilterId = await own(a, 'SP');
    bFilterId = await own(b, 'RN');
    await alertsOf(b, bFilterId, true).expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  it('BR-002-02: the baseline is stored under its owner, and only that owner’s filter was baselined', async () => {
    const baseline = await baselineOf(bFilterId);

    expect(baseline?.userId.toString()).toBe(b.id);
    expect(baseline?.knownCodes).toEqual(['RN1']);
  });

  it('BR-002-12 / TS-17: A switching B’s alerts answers exactly like a random or malformed id, and B’s stay as they were', async () => {
    const foreignOn = await answerOf(alertsOf(a, bFilterId, true));
    const foreignOff = await answerOf(alertsOf(a, bFilterId, false));

    expect(foreignOff).toEqual(foreignOn);
    expect(foreignOn).toEqual(await answerOf(alertsOf(a, RANDOM_ID, true)));
    expect(foreignOn).toEqual(NOT_FOUND);
    expect(await answerOf(alertsOf(a, 'not-an-id', true))).toEqual(NOT_FOUND);
    expect(await switchOf(bFilterId)).toBe(true);
    expect((await baselineOf(bFilterId))?.knownCodes).toEqual(['RN1']);
  });

  it('BR-002-02: A’s own switch never touches B’s, and A’s baseline is A’s own set', async () => {
    await alertsOf(a, aFilterId, true).expect(200);

    expect((await baselineOf(aFilterId))?.knownCodes).toEqual(['SP1']);
    expect((await baselineOf(aFilterId))?.userId.toString()).toBe(a.id);
    expect((await baselineOf(bFilterId))?.knownCodes).toEqual(['RN1']);

    await alertsOf(a, aFilterId, false).expect(200);

    expect(await baselineOf(aFilterId)).toBeNull();
    expect(await baselineOf(bFilterId)).not.toBeNull();
  });

  it('BR-002-12: A deleting B’s filter answers like a random id and leaves B’s baseline', async () => {
    const foreign = await answerOf(app.as(a).delete(`/api/saved-filters/${bFilterId}`));

    expect(foreign).toEqual(await answerOf(app.as(a).delete(`/api/saved-filters/${RANDOM_ID}`)));
    expect(foreign).toEqual(NOT_FOUND);
    expect(await baselineOf(bFilterId)).not.toBeNull();
    expect(await switchOf(bFilterId)).toBe(true);
  });

  it('BR-008-14: B’s alert state never appears in A’s list', async () => {
    const list = (await app.as(a).get('/api/saved-filters').expect(200)).body as {
      items: { _id: string; alertsEnabled: boolean }[];
    };

    expect(list.items.map((item) => item._id)).toEqual([aFilterId]);
    expect(list.items[0]?.alertsEnabled).toBe(false);
  });

  it('BR-002-11: an account id in the body of the switch is refused, and nothing changes', async () => {
    const refused = await app
      .as(a)
      .patch(`/api/saved-filters/${aFilterId}/alerts`)
      .send({ enabled: true, userId: b.id })
      .expect(400);

    expect(refused.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await switchOf(aFilterId)).toBe(false);
    expect(await baselineOf(aFilterId)).toBeNull();
  });

  it('BR-008-14: the switch without a signed-in account is 401, and changes nothing', async () => {
    const response = await request(app.harness.app.getHttpServer())
      .patch(`/api/saved-filters/${bFilterId}/alerts`)
      .send({ enabled: false })
      .expect(401);

    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(await switchOf(bFilterId)).toBe(true);
  });
});
