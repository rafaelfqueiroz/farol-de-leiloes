// SPEC-008 BR-008-02, AR-15, AR-37: the preference upsert against a real MongoDB. Concurrent writes of
// the same preference leave exactly one row and never raise; an account's write never touches another's.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose, { type Connection, type Model } from 'mongoose';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import { NotificationPreferencesRepository } from '../../src/notifications/notification-preferences.repository.js';
import {
  NotificationPreferenceEntity,
  NotificationPreferenceSchema,
} from '../../src/notifications/schemas/notification-preference.schema.js';
import { accessContextFactory, fakeAccessSources } from '../fakes/fake-access-sources.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { useTestDatabase } from '../support/test-database.js';

const A = '64b7f0000000000000000c0a';
const B = '64b7f0000000000000000c0b';
const REMINDER = 'PROPERTY_DATE_REMINDER';
const AT = new Date('2026-12-24T12:00:00.000Z');

describe('NotificationPreferencesRepository.upsertMany (integration)', () => {
  const db = useTestDatabase();
  const factory = accessContextFactory(fakeAccessSources());
  let connection: Connection;
  let model: Model<NotificationPreferenceEntity>;
  let repository: NotificationPreferencesRepository;

  beforeAll(async () => {
    applyMongooseDefaults();
    connection = await mongoose.createConnection(db.uri).asPromise();
    model = connection.model(
      NotificationPreferenceEntity.name,
      NotificationPreferenceSchema,
    ) as unknown as Model<NotificationPreferenceEntity>;
    await waitForIndexes(model);
    repository = new NotificationPreferencesRepository(model as never);
  });

  afterAll(async () => {
    await connection.close();
  });

  it('creates the row, then updates it in place: one row, the last value, createdAt kept', async () => {
    const ctx = await factory.forAccount({ userId: A, isAdmin: false });

    await repository.upsertMany(
      ctx,
      [{ eventType: REMINDER, channel: 'EMAIL', enabled: false }],
      AT,
    );
    const first = await repository.findAllOfAccount(ctx);
    await repository.upsertMany(
      ctx,
      [{ eventType: REMINDER, channel: 'EMAIL', enabled: true }],
      AT,
    );
    const second = await repository.findAllOfAccount(ctx);

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ enabled: true, eventType: REMINDER, channel: 'EMAIL' });
    expect(second[0]?.createdAt).toEqual(first[0]?.createdAt);
  });

  it('AR-37: many racing writes of one preference leave one row and raise nothing', async () => {
    const ctx = await factory.forAccount({ userId: B, isAdmin: false });

    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        repository.upsertMany(
          ctx,
          [{ eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: i % 2 === 0 }],
          AT,
        ),
      ),
    );

    expect(await repository.findAllOfAccount(ctx)).toHaveLength(1);
  });

  it('BR-008-02, ADR-006: a non-duplicate failure on the second write leaves no row of the list', async () => {
    const ctx = await factory.forAccount({ userId: '64b7f0000000000000000c0c', isAdmin: false });
    const real = model.updateOne.bind(model);
    let calls = 0;
    const spy = vi.spyOn(model, 'updateOne').mockImplementation(((...args: unknown[]) => {
      calls++;
      if (calls === 2) throw new Error('write failed');
      return (real as (...a: unknown[]) => unknown)(...args);
    }) as never);

    await expect(
      repository.upsertMany(
        ctx,
        [
          { eventType: REMINDER, channel: 'EMAIL', enabled: false },
          { eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: false },
        ],
        AT,
      ),
    ).rejects.toThrow('write failed');
    spy.mockRestore();

    expect(await repository.findAllOfAccount(ctx)).toEqual([]);
  });

  it('BR-002-02: one account’s write never changes another’s row', async () => {
    const ctxA = await factory.forAccount({ userId: A, isAdmin: false });
    const ctxB = await factory.forAccount({ userId: B, isAdmin: false });
    await repository.upsertMany(
      ctxA,
      [{ eventType: REMINDER, channel: 'EMAIL', enabled: true }],
      AT,
    );
    await repository.upsertMany(
      ctxB,
      [{ eventType: REMINDER, channel: 'EMAIL', enabled: false }],
      AT,
    );

    const [a] = await repository.findAllOfAccount(ctxA);
    expect(a).toMatchObject({ eventType: REMINDER, enabled: true });
    expect(
      (await repository.findAllOfAccountByJob(B)).find((r) => r.eventType === REMINDER)?.enabled,
    ).toBe(false);
  });

  it('SPEC-010 BR-010-15: the purge deletes every row of the account and is idempotent', async () => {
    expect(await repository.purgeAccountByJob(A)).toBeGreaterThan(0);
    expect(await repository.purgeAccountByJob(A)).toBe(0);
    expect(await repository.findAllOfAccountByJob(B)).not.toHaveLength(0);
  });
});
