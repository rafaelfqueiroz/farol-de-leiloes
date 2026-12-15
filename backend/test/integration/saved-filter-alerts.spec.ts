// SPEC-008 BR-008-14, BR-008-15, DL-008-04, DL-008-05 / BR-007-11 (#8): the alert switch of a saved
// filter over a real MongoDB (Testcontainers), through the real API, the production guards and a fake
// clock (TS-06). The catalogue is a small, hand-made sample; every expectation is worked out from it:
//
//   code  where                  what                                   active?  matches the filter
//   M1    RN NATAL Casa          a round still ahead                    yes      yes
//   M2    RN NATAL Casa          never collected (no rounds)            yes      yes
//   X1    RN PARNAMIRIM Casa     another city                           yes      no
//   T1    RN NATAL Apartamento   another type                           yes      no
//   U1    RN NATAL Casa          unavailable (left Caixa's list)        no       (would match)
//   P1    RN NATAL Casa          every round passed                     no       (would match)
//
// The filter is { state: RN, city: [Natal], propertyType: [Casa] }. Only the ACTIVE properties
// that match are baselined, the same set the search returns.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import request from 'supertest';
import { mongo, type Model, Types } from 'mongoose';
import { SavedFilterAlertsPersonalData } from '../../src/saved-filters/saved-filter-alerts.personal-data.js';
import { SavedFilterAlertsRepository } from '../../src/saved-filters/saved-filter-alerts.repository.js';
import { SavedFilterAlertEntity } from '../../src/saved-filters/schemas/saved-filter-alert.schema.js';
import { SavedFilterEntity } from '../../src/saved-filters/schemas/saved-filter.schema.js';
import { SavedFiltersModule } from '../../src/saved-filters/saved-filters.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  answerOf,
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from '../isolation/support/isolation-app.js';

const FUTURE = new Date('2099-06-01T13:00:00.000Z');
const PAST = new Date('2099-01-01T13:00:00.000Z');
const round = (date: Date) => ({ label: '1º Leilão', minimumPrice: null, date });

function property(code: string, city: string, type: string, extra: Record<string, unknown> = {}) {
  return {
    code,
    available: true,
    address: { state: 'RN', city },
    propertyType: type,
    updatedAt: new Date('2099-01-01T00:00:00.000Z'),
    ...extra,
  };
}

const CATALOGUE = [
  property('M1', 'NATAL', 'Casa', { rounds: [round(FUTURE)] }),
  property('M2', 'NATAL', 'Casa'),
  property('X1', 'PARNAMIRIM', 'Casa'),
  property('T1', 'NATAL', 'Apartamento'),
  property('U1', 'NATAL', 'Casa', { available: false }),
  property('P1', 'NATAL', 'Casa', { rounds: [round(PAST)] }),
];

const FILTER = { state: 'RN', city: ['Natal'], propertyType: ['Casa'] };

describe('the alert switch of a saved filter (integration)', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let ana: TestAccount;
  let bia: TestAccount;
  let filters: Model<unknown>;
  let alerts: Model<unknown>;
  let auctions: Model<unknown>;
  let counter = 0;

  beforeAll(async () => {
    app = await createIsolationApp(db, [SavedFiltersModule], { SAVED_FILTERS_MAX_PER_USER: '50' });
    const get = <T>(name: string) => app.harness.moduleRef.get<Model<T>>(getModelToken(name));
    filters = get(SavedFilterEntity.name);
    alerts = get(SavedFilterAlertEntity.name);
    auctions = get(AuctionEntity.name);
    await waitForIndexes(filters, alerts);
    await auctions.collection.insertMany(CATALOGUE.map((doc) => ({ ...doc })));
    [ana, bia] = await app.signUpAll('ana', 'bia');
  });

  afterAll(async () => {
    await app.close();
  });

  const create = async (criteria: object = FILTER, account = ana): Promise<string> => {
    counter += 1;
    const created = await app
      .as(account)
      .post('/api/saved-filters')
      .send({ name: `Filtro ${counter}`, filters: criteria })
      .expect(201);
    return (created.body as { _id: string })._id;
  };
  const switchAlerts = (id: string, enabled: boolean, account = ana) =>
    app.as(account).patch(`/api/saved-filters/${id}/alerts`).send({ enabled });
  const baselineOf = (id: string) =>
    alerts.collection.findOne({ savedFilterId: new Types.ObjectId(id) }) as Promise<{
      userId: Types.ObjectId;
      baselineAt: Date;
      knownCodes: string[];
    } | null>;
  const alertDocs = () => alerts.collection.countDocuments();
  const storedFilter = (id: string) =>
    filters.collection.findOne({ _id: new Types.ObjectId(id) }) as Promise<Record<
      string,
      unknown
    > | null>;

  it('BR-008-14 / DL-008-04: a new filter has alerts off, with no instant and no baseline', async () => {
    const id = await create();

    const list = (await app.as(ana).get('/api/saved-filters').expect(200)).body as {
      items: { _id: string; alertsEnabled: boolean; alertsEnabledAt: string | null }[];
    };

    expect(list.items.find((item) => item._id === id)).toMatchObject({
      alertsEnabled: false,
      alertsEnabledAt: null,
    });
    expect(await baselineOf(id)).toBeNull();
  });

  it('AR-28: a filter stored before SPEC-008 (no alert paths at all) reads as off', async () => {
    const inserted = await filters.collection.insertOne({
      userId: new Types.ObjectId(ana.id),
      name: 'Antigo',
      nameKey: 'antigo',
      slot: 49,
      filters: { state: 'RN' },
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    const list = (await app.as(ana).get('/api/saved-filters?pageSize=100').expect(200)).body as {
      items: { _id: string; alertsEnabled: boolean; alertsEnabledAt: string | null }[];
    };

    expect(list.items.find((item) => item._id === inserted.insertedId.toString())).toMatchObject({
      alertsEnabled: false,
      alertsEnabledAt: null,
    });
  });

  it('BR-008-15 / DL-008-05: turning on records the ACTIVE properties matching now as known, and only those', async () => {
    const id = await create();

    const response = await switchAlerts(id, true).expect(200);

    expect(response.body).toMatchObject({
      _id: id,
      alertsEnabled: true,
      alertsEnabledAt: app.harness.clock.now().toISOString(),
    });
    const baseline = await baselineOf(id);
    // M1, M2 match; X1 (city) and T1 (type) do not; U1 is unavailable and P1 is past (not active)
    expect([...(baseline?.knownCodes ?? [])].sort()).toEqual(['M1', 'M2']);
    expect(baseline?.baselineAt).toEqual(app.harness.clock.now());
    expect(baseline?.userId.toString()).toBe(ana.id);
  });

  it('BR-008-15: is the very set the search returns for the same criteria', async () => {
    const id = await create();
    await switchAlerts(id, true).expect(200);

    const found = (
      await request(app.harness.app.getHttpServer()).get(
        '/api/auctions?state=RN&city=Natal&propertyType=Casa&pageSize=100',
      )
    ).body as { items: { code: string }[] };

    expect(found.items.map((item) => item.code).sort()).toEqual(
      [...((await baselineOf(id))?.knownCodes ?? [])].sort(),
    );
  });

  it('BR-008-14: turning on again is idempotent: no re-baseline, the same instant and set', async () => {
    const id = await create();
    await switchAlerts(id, true).expect(200);
    const first = await baselineOf(id);
    await auctions.collection.insertOne(property('N1', 'NATAL', 'Casa')); // a new match, after the baseline
    app.harness.clock.advance(60_000);

    const again = await switchAlerts(id, true).expect(200);

    expect(again.body).toMatchObject({
      alertsEnabled: true,
      alertsEnabledAt: first?.baselineAt.toISOString(),
    });
    const after = await baselineOf(id);
    expect(after?.knownCodes.sort()).toEqual(['M1', 'M2']); // N1 stays "new", not baselined
    expect(after?.baselineAt).toEqual(first?.baselineAt);
    expect(await alertDocs()).toBeGreaterThan(0);
  });

  it('BR-008-14 / BR-008-15: off deletes the baseline; off again changes nothing; on again re-baselines', async () => {
    const id = await create();
    await switchAlerts(id, true).expect(200);

    const off = await switchAlerts(id, false).expect(200);

    expect(off.body).toMatchObject({ alertsEnabled: false, alertsEnabledAt: null });
    expect(await baselineOf(id)).toBeNull();
    expect((await storedFilter(id))?.['alertsEnabled']).toBe(false);
    await switchAlerts(id, false).expect(200); // idempotent
    expect(await baselineOf(id)).toBeNull();

    app.harness.clock.advance(60_000);
    const on = await switchAlerts(id, true).expect(200);

    expect(on.body).toMatchObject({ alertsEnabled: true });
    const baseline = await baselineOf(id);
    expect(baseline?.knownCodes.sort()).toEqual(['M1', 'M2', 'N1']); // N1 is known now
    expect(baseline?.baselineAt).toEqual(app.harness.clock.now());
  });

  it('BR-008-15: two requests turning on at once leave ONE baseline and both answer on', async () => {
    const id = await create();

    const answers = await Promise.all([1, 2, 3, 4, 5].map(() => answerOf(switchAlerts(id, true))));

    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200]);
    expect(
      answers.every((a) => (a.body as { alertsEnabled: boolean }).alertsEnabled === true),
    ).toBe(true);
    expect(await alerts.collection.countDocuments({ savedFilterId: new Types.ObjectId(id) })).toBe(
      1,
    );
  });

  it('ADR-006: a failure while recording the baseline leaves alerts OFF and no baseline (never on without one)', async () => {
    const id = await create();
    const repository = app.harness.moduleRef.get(SavedFilterAlertsRepository);
    const failing = vi
      .spyOn(repository, 'replaceBaseline')
      .mockRejectedValueOnce(new Error('the process died here'));

    await switchAlerts(id, true).expect(500);

    failing.mockRestore();
    expect((await storedFilter(id))?.['alertsEnabled']).toBe(false);
    expect(await baselineOf(id)).toBeNull();
    await switchAlerts(id, true).expect(200); // and the next attempt works
    expect(await baselineOf(id)).not.toBeNull();
  });

  it('BR-008-14: a rename keeps the alerts and the baseline', async () => {
    const id = await create();
    await switchAlerts(id, true).expect(200);

    const renamed = await app
      .as(ana)
      .patch(`/api/saved-filters/${id}`)
      .send({ name: 'Renomeado' })
      .expect(200);

    expect(renamed.body).toMatchObject({ name: 'Renomeado', alertsEnabled: true });
    expect(await baselineOf(id)).not.toBeNull();
  });

  it('BR-007-11 / BR-008-14: deleting the filter deletes its baseline in the same transaction', async () => {
    const id = await create();
    await switchAlerts(id, true).expect(200);
    const other = await create();
    await switchAlerts(other, true).expect(200);

    await app.as(ana).delete(`/api/saved-filters/${id}`).expect(204);

    expect(await storedFilter(id)).toBeNull();
    expect(await baselineOf(id)).toBeNull();
    expect(await baselineOf(other)).not.toBeNull(); // only that filter's
  });

  it('ADR-006: a failure while deleting the baseline keeps the filter (both or neither)', async () => {
    const id = await create();
    await switchAlerts(id, true).expect(200);
    const repository = app.harness.moduleRef.get(SavedFilterAlertsRepository);
    const failing = vi
      .spyOn(repository, 'deleteOfFilter')
      .mockRejectedValueOnce(new Error('the process died here'));

    await app.as(ana).delete(`/api/saved-filters/${id}`).expect(500);

    failing.mockRestore();
    expect(await storedFilter(id)).not.toBeNull();
    expect(await baselineOf(id)).not.toBeNull();
  });

  it('BR-007-11: deleting a filter that never had alerts still works', async () => {
    const id = await create();

    await app.as(ana).delete(`/api/saved-filters/${id}`).expect(204);

    expect(await storedFilter(id)).toBeNull();
  });

  it('AR-14: another account’s, a missing and a malformed id answer alike, and write nothing', async () => {
    const id = await create();
    const before = await alertDocs();

    const foreign = await answerOf(switchAlerts(id, true, bia));
    const missing = await answerOf(switchAlerts('64b7f00000000000000ffff1', true, ana));
    const malformed = await answerOf(switchAlerts('not-an-id', true, ana));

    expect(foreign).toEqual({ status: 404, body: { code: 'SAVED_FILTER_NOT_FOUND', context: {} } });
    expect(missing).toEqual(foreign);
    expect(malformed).toEqual(foreign);
    expect(await alertDocs()).toBe(before);
    expect((await storedFilter(id))?.['alertsEnabled']).toBe(false);
  });

  it('BR-008-14: criteria outside what the search accepts today are VALIDATION_FAILED, alerts stay off and nothing is written', async () => {
    // BR-007-10: a read keeps any stored text, so a stored filter may hold what the search refuses.
    const inserted = await filters.collection.insertOne({
      userId: new Types.ObjectId(ana.id),
      name: 'Estranho',
      nameKey: 'estranho',
      slot: 48,
      filters: { state: 'Rio de Janeiro' },
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const id = inserted.insertedId.toString();

    const response = await switchAlerts(id, true).expect(400);

    expect(response.body).toEqual({ code: 'VALIDATION_FAILED', context: { fields: ['state'] } });
    expect(await baselineOf(id)).toBeNull();
    expect((await storedFilter(id))?.['alertsEnabled']).toBeUndefined();
    // turning OFF never reads the criteria
    await switchAlerts(id, false).expect(200);
  });

  it('SPEC-010 BR-010-15: the purge of a closed account deletes its baselines, once, and only its own (a vanished filter leaves none)', async () => {
    const id = await create(FILTER, bia);
    await switchAlerts(id, true, bia).expect(200);
    const anas = await alertDocs();
    const provider = app.harness.moduleRef.get(SavedFilterAlertsPersonalData);

    const exported = (await provider.collect(await anAccessContext(bia.id))) as {
      items: { savedFilterId: string; knownCodes: number }[];
    };
    expect(exported.items).toEqual([
      expect.objectContaining({ savedFilterId: id, knownCodes: expect.any(Number) }),
    ]);

    await expect(provider.purge(bia.id)).resolves.toEqual({ deleted: 1 });
    await expect(provider.purge(bia.id)).resolves.toEqual({ deleted: 0 }); // idempotent
    expect(await baselineOf(id)).toBeNull();
    expect(await alertDocs()).toBe(anas - 1); // Ana's are untouched
  });

  describe('size of a baseline (BR-008-15)', () => {
    it('baselining a filter that matches 50,000 codes stores and reads back whole, far under the 16 MB document cap', async () => {
      const BIG = 50_000;
      // Caixa property numbers are 13 digits.
      const code = (n: number) => String(1_444_400_000_000 + n);
      const docs = Array.from({ length: BIG }, (_, n) => ({
        code: code(n),
        available: true,
        address: { state: 'SC', city: 'JOINVILLE' },
        propertyType: 'Casa',
        updatedAt: new Date('2099-01-01T00:00:00.000Z'),
      }));
      for (let from = 0; from < BIG; from += 10_000) {
        await auctions.collection.insertMany(docs.slice(from, from + 10_000));
      }
      const id = await create({ state: 'SC' });

      await switchAlerts(id, true).expect(200);

      const baseline = await baselineOf(id);
      expect(baseline?.knownCodes).toHaveLength(BIG);
      expect(new Set(baseline?.knownCodes).size).toBe(BIG);
      expect(baseline?.knownCodes[0]).toMatch(/^\d{13}$/);
      const bytes = mongo.BSON.calculateObjectSize(baseline as never);
      // Measured: about 25 bytes a code (type, index key, length, 13 digits, terminator), so 50,000
      // codes are about 1.3 MB and the 16 MB cap holds roughly 600,000 codes: more than the whole
      // catalogue could ever be.
      expect(bytes).toBeLessThan(2_000_000);
      expect(bytes / BIG).toBeLessThan(30);
      // and the export reads its size in the database, never the list
      const summary = await app.harness.moduleRef
        .get(SavedFilterAlertsRepository)
        .findAllForExport(await anAccessContext(ana.id));
      expect(summary.items.find((item) => item.savedFilterId.toString() === id)).toMatchObject({
        knownCodesCount: BIG,
      });
    }, 120_000);
  });
});
