// SPEC-008 BR-008-02, AR-27 / AR-29: the unique index of the notification preferences, built by the
// deploy's migration step (DV-34) instead of relying on Mongoose's autoIndex:
//
//   notificationpreferences { userId: 1, eventType: 1, channel: 1 } unique: one row per account,
//   event type and channel, whatever races (the upsert's loser is refused by the index).
//
// An EXPAND (AR-28): it only adds a collection and an index the previous release ignores, so a
// release can be rolled back over it. Not a contract step. The spec is the one the schema declares
// (notifications/schemas/notification-preference-indexes.spec.ts fails on any drift).
//
// Idempotent (AR-29): createIndexes with an index that already exists with the same keys and
// options is a no-op, and it creates the collection when missing. The collection is named here, not
// reached through the schema (migration.ts). No document is read or written.
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import type { Migration } from './migration.js';

export const NOTIFICATION_PREFERENCES_INDEXES: readonly mongo.IndexDescription[] = [
  { key: { userId: 1, eventType: 1, channel: 1 }, unique: true },
];

/** Creates every index above; answers the index names per collection. */
export async function createNotificationPreferencesIndexes(
  db: mongo.Db,
): Promise<Record<string, string[]>> {
  return {
    notificationpreferences: await db
      .collection('notificationpreferences')
      .createIndexes([...NOTIFICATION_PREFERENCES_INDEXES]),
  };
}

export const notificationPreferencesIndexes: Migration = {
  id: '0020-notification-preferences-indexes',
  description:
    'notificationpreferences: the unique account, event type and channel index (SPEC-008)',
  async up(db) {
    const created = await createNotificationPreferencesIndexes(db);
    // Index names only: no document content reaches the log (SC-15).
    new Logger('Migrations').log(
      `0020-notification-preferences-indexes ${JSON.stringify(created)}`,
    );
  },
};
