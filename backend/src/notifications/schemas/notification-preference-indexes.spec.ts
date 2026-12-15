// SPEC-008 AR-27 / AR-29: the index migration 0020 builds is exactly the one the schema declares.
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_PREFERENCES_INDEXES } from '../../migrations/0020-notification-preferences-indexes.migration.js';
import { NotificationPreferenceSchema } from './notification-preference.schema.js';

describe('the notification preference indexes mirror migration 0020 (no drift)', () => {
  it('declares the unique { userId, eventType, channel } and nothing else', () => {
    const declared = NotificationPreferenceSchema.indexes().map(([key, options]) => ({
      key,
      ...(options['unique'] ? { unique: true } : {}),
    }));

    expect(declared).toEqual([...NOTIFICATION_PREFERENCES_INDEXES]);
  });
});
