// SPEC-008 BR-008-11, BR-008-17 / SPEC-002 BR-002-02, BR-002-29 / AR-12 / TS-13: the job-only reads of
// favorites and alert filters for the daily digest. They work across accounts and have no API, so the
// data is made through the real API and read through each module's EXPORTED reader (the probe below
// injects them as another module would): every account gets its own rows and nothing of another's.
// That no controller can call them is test/structural/controller-no-job-methods.spec.ts.
import { Inject, Injectable, Module } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { FavoritesJobReader } from '../../src/favorites/favorites-job-reader.service.js';
import { FavoritesModule } from '../../src/favorites/favorites.module.js';
import { FavoriteEntity } from '../../src/favorites/schemas/favorite.schema.js';
import { SavedFiltersJobReader } from '../../src/saved-filters/saved-filters-job-reader.service.js';
import { SavedFiltersModule } from '../../src/saved-filters/saved-filters.module.js';
import { SavedFilterAlertEntity } from '../../src/saved-filters/schemas/saved-filter-alert.schema.js';
import { SavedFilterEntity } from '../../src/saved-filters/schemas/saved-filter.schema.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from './support/isolation-app.js';
import { AUTH_TEST_START } from '../support/auth-test-app.js';
import { isolationSpecFor } from './support/isolation-spec.js';

/** Stands for the digest job's module: it gets the readers only if the modules export them. */
@Injectable()
class DigestProbe {
  constructor(
    @Inject(FavoritesJobReader) readonly favorites: FavoritesJobReader,
    @Inject(SavedFiltersJobReader) readonly filters: SavedFiltersJobReader,
  ) {}
}

@Module({ imports: [FavoritesModule, SavedFiltersModule], providers: [DigestProbe] })
class DigestProbeModule {}

const NOBODY = '64b7f00000000000000a0a0a';

const auction = (code: string, state: string, city: string) => ({
  code,
  available: true,
  address: { state, city },
  updatedAt: new Date('2099-01-01T00:00:00.000Z'),
});

/** Every account id the reader pages over, one page of `limit` at a time. */
async function walk(
  reader: {
    pageAccountIdsByJob(request: {
      after: string | null;
      limit: number;
    }): Promise<{ accountIds: string[]; next: string | null }>;
  },
  limit: number,
): Promise<string[][]> {
  const pages: string[][] = [];
  let after: string | null = null;
  do {
    const page: { accountIds: string[]; next: string | null } = await reader.pageAccountIdsByJob({
      after,
      limit,
    });
    pages.push(page.accountIds);
    after = page.next;
  } while (after !== null);
  return pages;
}

isolationSpecFor('FavoriteEntity', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let probe: DigestProbe;
  let a: TestAccount;
  let b: TestAccount;
  let c: TestAccount;
  const ADDED = new Date('2026-03-01T10:00:00.000Z');
  const LATER = new Date('2026-03-02T10:00:00.000Z');
  // An ObjectId whose own timestamp is 2026-02-01T00:00:00Z (1 769 904 000 = 0x697e9780 seconds).
  const OLD_ID = new Types.ObjectId('697e97800000000000000001');

  beforeAll(async () => {
    app = await createIsolationApp(db, [DigestProbeModule]);
    probe = app.harness.moduleRef.get(DigestProbe);
    const get = (name: string) => app.harness.moduleRef.get<Model<unknown>>(getModelToken(name));
    await waitForIndexes(get(FavoriteEntity.name));
    await get(AuctionEntity.name).collection.insertMany([
      auction('A1', 'RN', 'NATAL'),
      auction('A2', 'RN', 'NATAL'),
      auction('B1', 'SP', 'CAMPINAS'),
    ]);
    [a, b, c] = await app.signUpAll('a', 'b', 'c');
    const favorites = get(FavoriteEntity.name).collection;
    const favorite = async (account: TestAccount, code: string, createdAt: Date) => {
      await app.as(account).post('/api/favorites').send({ code }).expect(201);
      await favorites.updateOne(
        { userId: new Types.ObjectId(account.id), auctionCode: code },
        { $set: { createdAt } },
      );
    };
    await favorite(a, 'A1', ADDED);
    await favorite(a, 'A2', LATER);
    await favorite(b, 'B1', ADDED);
    // A row with no createdAt: the instant is the one its id was made at.
    await favorites.insertOne({
      _id: OLD_ID,
      userId: new Types.ObjectId(b.id),
      auctionCode: 'A1',
      auction: new Types.ObjectId(),
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('AR-12: each account’s favorites, with when they were added, and no other’s', async () => {
    const ofA = await probe.favorites.findOfAccountByJob(a.id);
    const ofB = await probe.favorites.findOfAccountByJob(b.id);

    expect([...ofA].sort((x, y) => x.code.localeCompare(y.code))).toEqual([
      { code: 'A1', addedAt: ADDED },
      { code: 'A2', addedAt: LATER },
    ]);
    expect([...ofB].sort((x, y) => x.code.localeCompare(y.code))).toEqual([
      { code: 'A1', addedAt: new Date('2026-02-01T00:00:00.000Z') },
      { code: 'B1', addedAt: ADDED },
    ]);
  });

  it('AR-14: an account with none, an unknown id and a malformed one read nothing', async () => {
    expect(await probe.favorites.findOfAccountByJob(c.id)).toEqual([]);
    expect(await probe.favorites.findOfAccountByJob(NOBODY)).toEqual([]);
    expect(await probe.favorites.findOfAccountByJob('not-an-id')).toEqual([]);
  });

  it('AR-35: pages the accounts that have favorites, each once, by id', async () => {
    const [first, second] = [a.id, b.id].sort();

    expect(await walk(probe.favorites, 1)).toEqual([[first], [second], []]);
    expect(await walk(probe.favorites, 10)).toEqual([[first, second]]);
  });
});

isolationSpecFor('SavedFilterAlertEntity', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let probe: DigestProbe;
  let a: TestAccount;
  let b: TestAccount;
  let c: TestAccount;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    app = await createIsolationApp(db, [DigestProbeModule]);
    probe = app.harness.moduleRef.get(DigestProbe);
    const get = (name: string) => app.harness.moduleRef.get<Model<unknown>>(getModelToken(name));
    const filters = get(SavedFilterEntity.name);
    const alerts = get(SavedFilterAlertEntity.name);
    await waitForIndexes(filters, alerts);
    await get(AuctionEntity.name).collection.insertMany([
      auction('RN1', 'RN', 'NATAL'),
      auction('SP1', 'SP', 'CAMPINAS'),
    ]);
    [a, b, c] = await app.signUpAll('a', 'b', 'c');
    const save = async (account: TestAccount, name: string, criteria: object, on: boolean) => {
      const created = await app
        .as(account)
        .post('/api/saved-filters')
        .send({ name, filters: criteria })
        .expect(201);
      const id = (created.body as { _id: string })._id;
      if (on) {
        await app
          .as(account)
          .patch(`/api/saved-filters/${id}/alerts`)
          .send({ enabled: true })
          .expect(200);
      }
      ids[name] = id;
    };
    await save(a, 'natal', { state: 'RN', minPrice: '100000' }, false);
    await save(a, 'rn', { state: 'RN' }, true);
    await save(a, 'sp', { state: 'SP' }, true);
    await save(b, 'de b', { state: 'RN' }, true);
    await save(c, 'desligado', { state: 'SP' }, false);
    // Data no request can leave behind, which the read must still not report: a switch on with no
    // baseline (everything would be new, DL-008-05), a baseline whose switch is off, and a baseline
    // of B pointing at A's filter.
    await filters.collection.updateOne(
      { _id: new Types.ObjectId(ids['natal']) },
      { $set: { alertsEnabled: true } },
    );
    await filters.collection.updateOne(
      { _id: new Types.ObjectId(ids['desligado']) },
      { $set: { alertsEnabled: false } },
    );
    await alerts.collection.insertOne({
      userId: new Types.ObjectId(c.id),
      savedFilterId: new Types.ObjectId(ids['desligado']),
      baselineAt: new Date(),
      knownCodes: ['SP1'],
    });
    await alerts.collection.updateOne(
      { savedFilterId: new Types.ObjectId(ids['sp']) },
      { $set: { userId: new Types.ObjectId(b.id) } },
    );
  });

  afterAll(async () => {
    await app.close();
  });

  it('AR-12: one account’s filters with alerts on, with what each already knows', async () => {
    const found = await probe.filters.findAlertFiltersOfAccountByJob(a.id);

    expect(found).toEqual([
      {
        accountId: a.id,
        filterId: ids['rn'],
        name: 'rn',
        criteria: { state: 'RN' },
        enabledAt: AUTH_TEST_START,
        knownCodes: ['RN1'],
        unfollowedCodes: [],
        baselineAt: AUTH_TEST_START,
      },
    ]);
  });

  it('BR-002-02: another account’s filters are never among them', async () => {
    const found = await probe.filters.findAlertFiltersOfAccountByJob(b.id);

    expect(found.map((filter) => [filter.accountId, filter.filterId])).toEqual([
      [b.id, ids['de b']],
    ]);
  });

  it('AR-14: alerts off, an unknown id and a malformed one read nothing', async () => {
    expect(await probe.filters.findAlertFiltersOfAccountByJob(c.id)).toEqual([]);
    expect(await probe.filters.findAlertFiltersOfAccountByJob(NOBODY)).toEqual([]);
    expect(await probe.filters.findAlertFiltersOfAccountByJob('not-an-id')).toEqual([]);
  });

  it('AR-35: pages the accounts that have a baseline, each once, by id', async () => {
    // c's planted baseline lists it; its read above answers no filter.
    const all = [a.id, b.id, c.id].sort();

    expect(await walk(probe.filters, 2)).toEqual([all.slice(0, 2), all.slice(2)]);
    expect(await walk(probe.filters, 10)).toEqual([all]);
  });
});
