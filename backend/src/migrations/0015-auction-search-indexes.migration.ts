// SPEC-005 (#5) BR-005-07, BR-005-08, BR-005-09, AR-27 / AR-29: the indexes of the public search,
// built by the deploy's migration step (DV-34) instead of relying on Mongoose's autoIndex. Every
// search and every options list starts from the active predicate (`available: true`, then the
// rounds, BR-004-16), and the filters that follow are stored fields:
//
//   auctions { available: 1, propertyType: 1 }     the property type filter and its options list
//   auctions { available: 1, paymentMethods: 1 }   the payment filter (`$all`, multikey)
//   auctions { available: 1, occupancy: 1 }        the occupancy filter (`$in: [value, null]`)
//
// The state, city and neighborhood filters, the cities and neighborhoods options and the modality
// filter are served by the indexes that already exist ({ 'address.state', 'address.city',
// 'address.neighborhood' }, { 'currentPhase.modality' }); `available` alone is indexed too, and
// `{ available, rounds.date }` serves the active predicate (migration 0012). A small, modest set:
// the collection is tens of thousands of documents and the fields below are the ones a search
// narrows by before it computes anything.
//
// The older `{ propertyType: 1 }` index (migration 0012) stays: migrations only go forward and this
// one drops nothing. Every search starts with `available: true`, so the compound index above serves
// the property type filter and the older one likely serves no query now; dropping it is a later
// migration of its own, once its usage is checked.
//
// NOT indexed: the current round, the current minimum price, the discount and the current round's
// date. They depend on the instant of the read and are never stored (BR-004-13, DL-004-06): the
// search computes them for the properties the indexed filters left (utils/auction-search.ts), and
// an index over a stored price would answer a different question than BR-005-10 asks.
//
// The specs are the ones the schema declares (auctions/schemas/auction-search-indexes.spec.ts fails
// on any drift), so autoIndex, where it still runs, finds them in place and changes nothing.
//
// Idempotent (AR-29): createIndexes with an index that already exists with the same keys and options
// is a no-op. The collection is named here, not reached through the schema (migration.ts). No
// document is read or written.
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import type { Migration } from './migration.js';

export const AUCTION_SEARCH_INDEXES: readonly mongo.IndexDescription[] = [
  { key: { available: 1, propertyType: 1 } },
  { key: { available: 1, paymentMethods: 1 } },
  { key: { available: 1, occupancy: 1 } },
];

/** Creates every index above; answers the index names per collection. */
export async function createAuctionSearchIndexes(db: mongo.Db): Promise<Record<string, string[]>> {
  return {
    auctions: await db.collection('auctions').createIndexes([...AUCTION_SEARCH_INDEXES]),
  };
}

export const auctionSearchIndexes: Migration = {
  id: '0015-auction-search-indexes',
  description:
    'auctions: the property type, payment method and occupancy filters of the search (SPEC-005)',
  async up(db) {
    const created = await createAuctionSearchIndexes(db);
    // Index names only: no document content reaches the log (SC-15).
    new Logger('Migrations').log(`0015-auction-search-indexes ${JSON.stringify(created)}`);
  },
};
