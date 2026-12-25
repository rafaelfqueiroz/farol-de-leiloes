// SPEC-008 AR-27 / AR-29: the index migration 0022 builds on auctions, for the digest's 6-month rule,
// is declared by the schema.
import { describe, expect, it } from 'vitest';
import { DIGEST_INDEXES } from '../../migrations/0022-digest-indexes.migration.js';
import { AuctionSchema } from './auction.schema.js';

describe('the digest’s auction index mirrors migration 0022 (no drift)', () => {
  it('is declared by the schema', () => {
    const declared = AuctionSchema.indexes().map(([key]) => ({ key }));

    for (const index of DIGEST_INDEXES['auctions'] ?? []) {
      expect(declared).toContainEqual({ key: index.key });
    }
    expect(DIGEST_INDEXES['auctions']).toHaveLength(1);
  });
});
