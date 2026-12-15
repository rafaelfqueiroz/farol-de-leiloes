// SPEC-008 AR-29: the indexes migration 0021 builds in production are exactly the ones the schema
// declares, so autoIndex (where it runs) and the migration never disagree.
import { describe, expect, it } from 'vitest';
import { SAVED_FILTER_ALERTS_INDEXES } from '../../migrations/0021-saved-filter-alerts-indexes.migration.js';
import { SavedFilterAlertSchema } from './saved-filter-alert.schema.js';

describe('the saved-filter-alert indexes mirror migration 0021 (no drift)', () => {
  it('declares the indexes the migration builds', () => {
    const declared = SavedFilterAlertSchema.indexes().map(([key, options]) => ({
      key,
      ...(options['unique'] ? { unique: true } : {}),
    }));

    expect(declared).toEqual(SAVED_FILTER_ALERTS_INDEXES);
  });

  it('BR-008-15: one baseline per saved filter is a unique index', () => {
    expect(SAVED_FILTER_ALERTS_INDEXES).toContainEqual({ key: { savedFilterId: 1 }, unique: true });
  });
});
