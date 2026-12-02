// SPEC-007 (#7) AR-27 / AR-29: the indexes migration 0017 builds in production are exactly the ones
// the schema declares for the new reminder fields, so autoIndex (where it runs) and the migration
// never disagree. The old indexes are the schema's own and stay (AR-28).
import { describe, expect, it } from 'vitest';
import { REMINDER_INDEXES } from '../../migrations/0017-reminders-model.migration.js';
import { ReminderSchema } from './reminder.schema.js';

describe('the reminder indexes mirror migration 0017 (no drift)', () => {
  const declared = ReminderSchema.indexes().map(([key, options]) => ({
    key,
    ...(options['unique'] ? { unique: true } : {}),
    ...(options['partialFilterExpression']
      ? { partialFilterExpression: options['partialFilterExpression'] as object }
      : {}),
  }));

  it('declares the three indexes the migration builds', () => {
    expect(
      declared.filter(
        (index) => 'state' in index.key || 'auctionCode' in index.key || 'roundLabel' in index.key,
      ),
    ).toEqual(REMINDER_INDEXES);
  });

  it('AR-28: keeps the indexes the previous release queries by', () => {
    expect(declared).toContainEqual({ key: { scheduledAt: 1, status: 1 } });
    expect(declared).toContainEqual({ key: { userId: 1, auction: 1 } });
  });
});
