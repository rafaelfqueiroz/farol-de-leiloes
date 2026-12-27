// SPEC-011 AR-27 / AR-29: the index migration 0023 builds in production for `offices` is exactly the
// one the schema declares (no drift).
import { describe, expect, it } from 'vitest';
import { OFFICE_INDEXES } from '../../migrations/0023-office-indexes.migration.js';
import { OfficeSchema } from './office.schema.js';

describe('the office index mirrors migration 0023 (no drift)', () => {
  it('BR-011-02: one office per subscription', () => {
    // Every option, so that one added on a single side is a drift too.
    const declared = OfficeSchema.indexes().map(([key, options]) => ({ key, ...options }));

    expect(declared).toEqual(OFFICE_INDEXES['offices']);
  });
});
