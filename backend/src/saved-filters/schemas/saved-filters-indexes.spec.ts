// SPEC-007 (#7) AR-27 / AR-29: the indexes migration 0016 builds in production are exactly the ones
// the schema declares for nameKey and slot, so autoIndex (where it runs) and the migration never
// disagree. The old exact-name index and the userId index are the schema's own and stay (AR-28).
import { describe, expect, it } from 'vitest';
import { SAVED_FILTER_NAME_INDEXES } from '../../migrations/0016-saved-filter-names.migration.js';
import { SavedFilterSchema } from './saved-filter.schema.js';

describe('the saved-filter indexes mirror migration 0016 (no drift)', () => {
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

  it('AR-28: keeps the old exact-name unique index until a contract step', () => {
    expect(declared).toContainEqual({ key: { userId: 1, name: 1 }, unique: true });
  });
});
