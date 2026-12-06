// SPEC-007 (#7) AR-27 / AR-29: the indexes migration 0016 builds in production are exactly the ones
// the schema declares for nameKey and slot, so autoIndex (where it runs) and the migration never
// disagree. The AR-28 contract (migration 0019) dropped the old exact-name index and made both
// fields required, so the schema declares neither the index nor an optional field back.
import { describe, expect, it } from 'vitest';
import { SAVED_FILTER_NAME_INDEXES } from '../../migrations/0016-saved-filter-names.migration.js';
import { LEGACY_SAVED_FILTER_INDEX } from '../../migrations/0019-spec-007-contract.migration.js';
import { SavedFilterSchema } from './saved-filter.schema.js';

describe('the saved-filter indexes mirror migrations 0016 and 0019 (no drift)', () => {
  const declared = SavedFilterSchema.indexes().map(([key, options]) => ({
    key,
    ...(options['unique'] ? { unique: true } : {}),
    ...(options['partialFilterExpression']
      ? { partialFilterExpression: options['partialFilterExpression'] as object }
      : {}),
  }));

  it('declares the nameKey and slot indexes the migration builds', () => {
    expect(declared.filter((index) => 'nameKey' in index.key || 'slot' in index.key)).toEqual(
      SAVED_FILTER_NAME_INDEXES,
    );
  });

  it('AR-28 contract: no longer declares the exact-name index 0019 dropped', () => {
    expect(LEGACY_SAVED_FILTER_INDEX).toBe('userId_1_name_1');
    expect(declared).not.toContainEqual(expect.objectContaining({ key: { userId: 1, name: 1 } }));
  });

  it('AR-28 contract: nameKey and slot are required (0019 verified every filter has them)', () => {
    expect(SavedFilterSchema.path('nameKey').isRequired).toBe(true);
    expect(SavedFilterSchema.path('slot').isRequired).toBe(true);
  });
});
