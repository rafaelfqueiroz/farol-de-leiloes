// SPEC-005 (#5) AR-29: 0015-auction-search-indexes against a recording fake of the driver (TS-04:
// the expectations are the exact index specs). That they equal the schema's is
// auctions/schemas/auction-search-indexes.spec.ts; the run against MongoDB is
// test/integration/auction-search-indexes-migration.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import {
  AUCTION_SEARCH_INDEXES,
  auctionSearchIndexes,
  createAuctionSearchIndexes,
} from './0015-auction-search-indexes.migration.js';

function fakeDb() {
  const createIndexes = vi.fn((indexes: mongo.IndexDescription[]) =>
    Promise.resolve(indexes.map((index) => Object.keys(index.key).join('_'))),
  );
  const collection = vi.fn().mockReturnValue({ createIndexes });
  return { db: { collection } as unknown as mongo.Db, collection, createIndexes };
}

describe('createAuctionSearchIndexes', () => {
  it('creates the property type, payment method and occupancy indexes on auctions', async () => {
    const { db, collection, createIndexes } = fakeDb();

    await expect(createAuctionSearchIndexes(db)).resolves.toEqual({
      auctions: ['available_propertyType', 'available_paymentMethods', 'available_occupancy'],
    });

    expect(collection.mock.calls).toEqual([['auctions']]);
    expect(createIndexes).toHaveBeenCalledWith([
      { key: { available: 1, propertyType: 1 } },
      { key: { available: 1, paymentMethods: 1 } },
      { key: { available: 1, occupancy: 1 } },
    ]);
  });

  it('indexes no computed field: the price, discount and date depend on the instant (BR-004-13)', () => {
    const fields = AUCTION_SEARCH_INDEXES.flatMap((index) => Object.keys(index.key));

    expect(fields.filter((field) => /^_|price|discount|round|date/i.test(field))).toEqual([]);
  });

  it('fails the run when the driver refuses an index (the deploy stops, DV-34)', async () => {
    const { db, createIndexes } = fakeDb();
    createIndexes.mockRejectedValueOnce(new Error('IndexOptionsConflict'));

    await expect(createAuctionSearchIndexes(db)).rejects.toThrow('IndexOptionsConflict');
  });

  it('is a registered migration that logs index names only', async () => {
    const { db } = fakeDb();

    expect(auctionSearchIndexes.id).toBe('0015-auction-search-indexes');
    await expect(auctionSearchIndexes.up(db)).resolves.toBeUndefined();
  });
});
