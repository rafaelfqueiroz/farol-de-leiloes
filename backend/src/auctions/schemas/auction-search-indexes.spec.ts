// SPEC-005 AR-27 / AR-29: the indexes migration 0015 builds in production are exactly the ones the
// schema declares for the search, so autoIndex (where it runs) and the migration never disagree.
import { describe, expect, it } from 'vitest';
import { AUCTION_SEARCH_INDEXES } from '../../migrations/0015-auction-search-indexes.migration.js';
import { AuctionSchema } from './auction.schema.js';

describe('the search indexes mirror the schema (no drift)', () => {
  it('every index the migration builds is declared by the schema', () => {
    const declared = AuctionSchema.indexes().map(([key]) => ({ key }));

    for (const index of AUCTION_SEARCH_INDEXES) {
      expect(declared).toContainEqual({ key: index.key });
    }
  });

  it('the schema declares no other index over the three search fields', () => {
    const searchKeys = AuctionSchema.indexes()
      .map(([key]) => Object.keys(key).join('_'))
      .filter((name) => /^available_(propertyType|paymentMethods|occupancy)$/.test(name));

    expect(searchKeys.sort()).toEqual(
      AUCTION_SEARCH_INDEXES.map((index) => Object.keys(index.key).join('_')).sort(),
    );
  });
});
