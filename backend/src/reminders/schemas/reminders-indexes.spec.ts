// SPEC-007 (#7) AR-27 / AR-29: the indexes migrations 0017 and 0019 build in production are exactly
// the ones the schema declares for the reminder fields, so autoIndex (where it runs) and the
// migrations never disagree. The AR-28 contract (0019) dropped the previous release's indexes, so
// the schema must not declare them back.
import { describe, expect, it } from 'vitest';
import { REMINDER_INDEXES } from '../../migrations/0017-reminders-model.migration.js';
import {
  CONTRACTED_UNIQUE_REMINDER_INDEX,
  LEGACY_REMINDER_INDEXES,
} from '../../migrations/0019-spec-007-contract.migration.js';
import { ReminderSchema } from './reminder.schema.js';

describe('the reminder indexes mirror migrations 0017 and 0019 (no drift)', () => {
  const declared = ReminderSchema.indexes().map(([key, options]) => ({
    key,
    ...(options['unique'] ? { unique: true } : {}),
    ...(options['partialFilterExpression']
      ? { partialFilterExpression: options['partialFilterExpression'] as object }
      : {}),
  }));
  const nameOf = (key: Record<string, unknown>) =>
    Object.entries(key)
      .map(([field, order]) => `${field}_${String(order)}`)
      .join('_');

  it('declares the three indexes the migrations build', () => {
    expect(
      declared.filter(
        (index) => 'state' in index.key || 'auctionCode' in index.key || 'roundLabel' in index.key,
      ),
    ).toEqual([
      ...REMINDER_INDEXES.slice(0, 2),
      {
        key: CONTRACTED_UNIQUE_REMINDER_INDEX.key,
        unique: true,
        partialFilterExpression: CONTRACTED_UNIQUE_REMINDER_INDEX.partialFilterExpression,
      },
    ]);
  });

  it('AR-28 contract: declares none of the indexes 0019 dropped, nor any on a legacy field', () => {
    const names = declared.map((index) => nameOf(index.key));
    for (const legacy of LEGACY_REMINDER_INDEXES) expect(names).not.toContain(legacy);
    for (const index of declared) {
      for (const field of ['status', 'scheduledAt', 'channel']) {
        expect(index.key).not.toHaveProperty(field);
        expect(index.partialFilterExpression ?? {}).not.toHaveProperty(field);
      }
    }
  });

  it('keeps the indexes the reads by owner and auction use', () => {
    expect(declared).toContainEqual({ key: { userId: 1, auction: 1 } });
  });
});
