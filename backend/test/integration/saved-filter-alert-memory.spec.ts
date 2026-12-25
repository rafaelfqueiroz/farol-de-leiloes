// SPEC-008 BR-008-15..17, BR-008-24 (#8): what a filter's baseline keeps between digests, written by
// the digest job. The write requires the same baseline it was read from and never inserts, so alerts
// turned off, or off and on, while a digest was being composed win (ADR-006).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { type Connection, type Model, Types } from 'mongoose';
import { SavedFilterAlertsJobWriter } from '../../src/saved-filters/saved-filter-alerts-job-writer.service.js';
import { SavedFilterAlertsPersonalData } from '../../src/saved-filters/saved-filter-alerts.personal-data.js';
import { SavedFiltersJobReader } from '../../src/saved-filters/saved-filters-job-reader.service.js';
import { SavedFilterAlertEntity } from '../../src/saved-filters/schemas/saved-filter-alert.schema.js';
import { SavedFiltersModule } from '../../src/saved-filters/saved-filters.module.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from '../isolation/support/isolation-app.js';

describe('a filter’s memory between digests (integration)', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let ana: TestAccount;
  let bia: TestAccount;
  let alerts: Model<unknown>;
  let counter = 0;

  beforeAll(async () => {
    app = await createIsolationApp(db, [SavedFiltersModule], { SAVED_FILTERS_MAX_PER_USER: '50' });
    alerts = app.harness.moduleRef.get(getModelToken(SavedFilterAlertEntity.name));
    [ana, bia] = await app.signUpAll('ana', 'bia');
  });
  afterAll(async () => {
    await app.close();
  });

  const writer = () => app.harness.moduleRef.get(SavedFilterAlertsJobWriter);
  const reader = () => app.harness.moduleRef.get(SavedFiltersJobReader);
  const switchAlerts = (id: string, enabled: boolean) =>
    app.as(ana).patch(`/api/saved-filters/${id}/alerts`).send({ enabled }).expect(200);
  const stored = (id: string) =>
    alerts.collection.findOne({ savedFilterId: new Types.ObjectId(id) });
  const readFilter = async (id: string) =>
    (await reader().findAlertFiltersOfAccountByJob(ana.id)).find((f) => f.filterId === id);

  async function filterWithAlerts(): Promise<{ id: string; enabledAt: Date }> {
    counter += 1;
    const created = await app
      .as(ana)
      .post('/api/saved-filters')
      .send({ name: `Filtro ${counter}`, filters: { state: 'RN' } })
      .expect(201);
    const id = (created.body as { _id: string })._id;
    app.harness.clock.advance(60_000);
    await switchAlerts(id, true);
    return { id, enabledAt: app.harness.clock.now() };
  }

  const save = async (accountId: string, filterId: string, baselineAt: Date) => {
    const connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
    let written = false;
    await connection.transaction(async (session) => {
      written = await writer().saveByJob(session, accountId, filterId, baselineAt, {
        knownCodes: ['A', 'B', 'C'],
        unfollowedCodes: ['B'],
      });
    });
    return written;
  };

  it('a baseline that never stopped following anything reads with no unfollowed code', async () => {
    const { id, enabledAt } = await filterWithAlerts();

    await expect(readFilter(id)).resolves.toMatchObject({
      knownCodes: [],
      unfollowedCodes: [],
      baselineAt: enabledAt,
    });
  });

  it('keeps the known and the unfollowed codes of the baseline it was read from', async () => {
    const { id, enabledAt } = await filterWithAlerts();

    await expect(save(ana.id, id, enabledAt)).resolves.toBe(true);

    await expect(readFilter(id)).resolves.toMatchObject({
      knownCodes: ['A', 'B', 'C'],
      unfollowedCodes: ['B'],
      baselineAt: enabledAt,
    });
  });

  it('writes nothing, and inserts nothing, once the alerts were turned off', async () => {
    const { id, enabledAt } = await filterWithAlerts();
    await switchAlerts(id, false);

    await expect(save(ana.id, id, enabledAt)).resolves.toBe(false);
    expect(await stored(id)).toBeNull();
  });

  it('leaves a baseline taken again in the meantime as it is', async () => {
    const { id, enabledAt } = await filterWithAlerts();
    await switchAlerts(id, false);
    app.harness.clock.advance(60_000);
    await switchAlerts(id, true);

    await expect(save(ana.id, id, enabledAt)).resolves.toBe(false);
    expect(await stored(id)).toMatchObject({ knownCodes: [] });
  });

  it('AR-12: never writes another account’s baseline', async () => {
    const { id, enabledAt } = await filterWithAlerts();

    await expect(save(bia.id, id, enabledAt)).resolves.toBe(false);
    expect(await stored(id)).toMatchObject({ knownCodes: [] });
  });

  it('BR-008-15: a new baseline forgets what an old one stopped following', async () => {
    const { id, enabledAt } = await filterWithAlerts();
    await save(ana.id, id, enabledAt);
    // A baseline left behind (the switch off, its document still there).
    const filters = app.harness.moduleRef.get<Connection>(getConnectionToken());
    await filters
      .collection('savedfilters')
      .updateOne({ _id: new Types.ObjectId(id) }, { $set: { alertsEnabled: false } });

    await switchAlerts(id, true);

    expect(await stored(id)).not.toHaveProperty('unfollowedCodes');
  });

  it('SPEC-010 BR-010-08: the export holds how many codes are unfollowed, never which', async () => {
    const { id, enabledAt } = await filterWithAlerts();
    await save(ana.id, id, enabledAt);
    const provider = app.harness.moduleRef.get(SavedFilterAlertsPersonalData);

    const exported = (await provider.collect(await anAccessContext(ana.id))) as {
      items: { savedFilterId: string }[];
    };

    expect(exported.items.find((item) => item.savedFilterId === id)).toEqual({
      savedFilterId: id,
      baselineAt: enabledAt,
      knownCodes: 3,
      unfollowedCodes: 1,
    });
  });
});
