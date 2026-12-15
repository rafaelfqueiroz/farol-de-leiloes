// SPEC-008 BR-008-02, AR-29: 0020-notification-preferences-indexes against a recording fake of the
// driver (TS-04). That it equals the schema's is notifications/schemas/notification-preference-indexes.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import {
  createNotificationPreferencesIndexes,
  notificationPreferencesIndexes,
} from './0020-notification-preferences-indexes.migration.js';

function fakeDb() {
  const createIndexes = vi.fn((indexes: mongo.IndexDescription[]) =>
    Promise.resolve(indexes.map((index) => Object.keys(index.key).join('_'))),
  );
  const collection = vi.fn().mockReturnValue({ createIndexes });
  return { db: { collection } as unknown as mongo.Db, collection, createIndexes };
}

describe('createNotificationPreferencesIndexes', () => {
  it('creates the unique account, event type and channel index on notificationpreferences', async () => {
    const { db, collection, createIndexes } = fakeDb();

    await expect(createNotificationPreferencesIndexes(db)).resolves.toEqual({
      notificationpreferences: ['userId_eventType_channel'],
    });

    expect(collection.mock.calls).toEqual([['notificationpreferences']]);
    expect(createIndexes).toHaveBeenCalledWith([
      { key: { userId: 1, eventType: 1, channel: 1 }, unique: true },
    ]);
  });

  it('fails the run when the driver refuses the index (DV-34)', async () => {
    const { db, createIndexes } = fakeDb();
    createIndexes.mockRejectedValueOnce(new Error('IndexOptionsConflict'));

    await expect(createNotificationPreferencesIndexes(db)).rejects.toThrow('IndexOptionsConflict');
  });

  it('is a registered, forward-only migration that is not a contract step', async () => {
    const { db } = fakeDb();

    expect(notificationPreferencesIndexes.id).toBe('0020-notification-preferences-indexes');
    expect(notificationPreferencesIndexes.contract).toBeUndefined();
    await expect(notificationPreferencesIndexes.up(db)).resolves.toBeUndefined();
  });
});
