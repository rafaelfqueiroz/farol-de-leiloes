// SPEC-002 BR-002-02 / TS-13..TS-17, SPEC-008 BR-008-02: notification preferences are the account's own
// data. Two accounts through the real API: B's choices never reach A's list; A's writes never touch
// B's rows; an account id planted in the request is refused; a support grant's view and a missing
// id never reach the record.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { DomainError } from '../../src/common/errors/domain-error.js';
import { NotificationPreferencesRepository } from '../../src/notifications/notification-preferences.repository.js';
import { NotificationsModule } from '../../src/notifications/notifications.module.js';
import { NotificationPreferenceEntity } from '../../src/notifications/schemas/notification-preference.schema.js';
import { accessContextFactory, fakeAccessSources } from '../fakes/fake-access-sources.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  answerOf,
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from './support/isolation-app.js';
import { isolationSpecFor } from './support/isolation-spec.js';

type Listed = { preferences: { eventType: string; channels: { enabled: boolean }[] }[] };

isolationSpecFor('NotificationPreferenceEntity', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let a: TestAccount;
  let b: TestAccount;

  const enabledOf = async (account: TestAccount, eventType: string) => {
    const body = (await app.as(account).get('/api/notifications/preferences').expect(200))
      .body as Listed;
    return body.preferences.find((item) => item.eventType === eventType)?.channels[0]?.enabled;
  };
  const set = (account: TestAccount, eventType: string, enabled: boolean) =>
    app
      .as(account)
      .put('/api/notifications/preferences')
      .send({ preferences: [{ eventType, channel: 'EMAIL', enabled }] });

  beforeAll(async () => {
    app = await createIsolationApp(db, [NotificationsModule]);
    await waitForIndexes(
      app.harness.moduleRef.get<Model<unknown>>(getModelToken(NotificationPreferenceEntity.name)),
    );
    [a, b] = await app.signUpAll('a', 'b');
    await set(b, 'PROPERTY_DATE_REMINDER', false).expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  it('BR-002-02 / TS-16: B’s choice never reaches A’s list, and A’s default stays on', async () => {
    expect(await enabledOf(b, 'PROPERTY_DATE_REMINDER')).toBe(false);
    expect(await enabledOf(a, 'PROPERTY_DATE_REMINDER')).toBe(true);
  });

  it('BR-002-02: A changing the same event writes A’s own row and leaves B’s', async () => {
    await set(a, 'PROPERTY_DATE_REMINDER', false).expect(200);
    await set(a, 'PROPERTY_DATE_REMINDER', true).expect(200);

    expect(await enabledOf(a, 'PROPERTY_DATE_REMINDER')).toBe(true);
    expect(await enabledOf(b, 'PROPERTY_DATE_REMINDER')).toBe(false);
    const model = app.harness.moduleRef.get<Model<unknown>>(
      getModelToken(NotificationPreferenceEntity.name),
    );
    expect(await model.countDocuments({ eventType: 'PROPERTY_DATE_REMINDER' })).toBe(2);
  });

  it('BR-002-11: an account id in the body, query or a header is refused or ignored', async () => {
    const as = app.as(a);
    const refused = await as
      .put('/api/notifications/preferences')
      .send({ preferences: [], userId: b.id })
      .expect(400);
    expect(refused.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    const planted = await as
      .put('/api/notifications/preferences')
      .send({
        preferences: [
          { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false, userId: b.id },
        ],
      })
      .expect(400);
    expect(planted.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    await as.get(`/api/notifications/preferences?userId=${b.id}`).set('X-User-Id', b.id);
    expect(await enabledOf(a, 'PROPERTY_DATE_REMINDER')).toBe(true);
    expect(await enabledOf(b, 'PROPERTY_DATE_REMINDER')).toBe(false);
  });

  it('BR-002-02 / BR-002-23: a support grant’s view and a missing id never reach the record', async () => {
    const repository = app.harness.moduleRef.get(NotificationPreferencesRepository);
    const factory = accessContextFactory(fakeAccessSources());
    const own = await factory.forAccount({ userId: b.id, isAdmin: false });
    const view = factory.supportGrantView(own);

    await expect(repository.findAllOfAccount(view)).rejects.toEqual(new DomainError('NOT_FOUND'));
    await expect(repository.findAllForExport(view)).rejects.toEqual(new DomainError('NOT_FOUND'));
    await expect(
      repository.upsertMany(view, [
        { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: true },
      ]),
    ).rejects.toEqual(new DomainError('FORBIDDEN'));
    const missing = await factory.forAccount({
      userId: '64b7f00000000000000ffff1',
      isAdmin: false,
    });
    expect(await repository.findAllOfAccount(missing)).toEqual([]);
    expect(await enabledOf(b, 'PROPERTY_DATE_REMINDER')).toBe(false);
  });

  it('BR-002-11: without a signed-in account the route is 401 and changes nothing', async () => {
    const response = await answerOf(
      app
        .as({ ...a, token: 'not-a-token' })
        .put('/api/notifications/preferences')
        .send({ preferences: [] }),
    );
    expect(response.status).toBe(401);
    expect(await enabledOf(b, 'PROPERTY_DATE_REMINDER')).toBe(false);
  });
});
