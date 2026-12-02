// AR-33, SC-10, BR-007-10: a saved filter is read as saved, so the only way to a search query is
// toSearchQuery, which runs the search's own validation again.
import { describe, expect, it } from 'vitest';
import { Decimal } from '../common/money/money.js';
import { DomainError } from '../common/errors/domain-error.js';
import { AuctionSort } from '../auctions/domain/search.js';
import type { FilterData } from './interfaces/saved-filter.interface.js';
import { toSearchQuery } from './saved-filter-query.js';

describe('toSearchQuery', () => {
  it('SC-10: refuses a read filter the search would refuse, naming the fields', async () => {
    const filters: FilterData = {
      city: Array.from({ length: 31 }, (_, index) => `Cidade ${index}`),
      sort: 'x',
    };

    const error = await toSearchQuery(filters).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('VALIDATION_FAILED');
    expect((error as DomainError).context).toEqual({
      fields: expect.arrayContaining(['city', 'sort']),
    });
    expect(JSON.stringify((error as DomainError).context)).not.toContain('Cidade 0');
  });

  it('BR-007-10: a valid saved filter becomes the query the search builds for the same query string', async () => {
    const query = await toSearchQuery({
      state: 'SP',
      city: ['Campinas', 'Sorocaba'],
      modality: ['SFI_AUCTION'],
      paymentMethods: ['FGTS'],
      occupancy: 'OCCUPIED',
      minPrice: new Decimal('50000.10'),
      maxPrice: new Decimal('300000'),
      minDiscount: new Decimal('39.9'),
      sort: 'price_asc',
    });

    // ?state=SP&city=Campinas,Sorocaba&modality=SFI_AUCTION&paymentMethods=FGTS&occupancy=OCCUPIED
    //  &minPrice=50000.10&maxPrice=300000.00&minDiscount=39.90&sort=price_asc
    expect({ ...query }).toEqual({
      page: 1,
      pageSize: 20,
      state: 'SP',
      city: ['Campinas', 'Sorocaba'],
      modality: ['SFI_AUCTION'],
      paymentMethods: ['FGTS'],
      occupancy: 'OCCUPIED',
      minPrice: new Decimal('50000.10'),
      maxPrice: new Decimal('300000.00'),
      minDiscount: new Decimal('39.90'),
      sort: AuctionSort.PRICE_ASC,
    });
  });

  it('SC-10: refuses a saved city holding a comma instead of splitting it into two', async () => {
    await expect(toSearchQuery({ city: ['Campinas, SP'] })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      context: { fields: ['city'] },
    });
  });

  it('keeps the search default sort when none was saved', async () => {
    expect((await toSearchQuery({ state: 'SP' })).sort).toBe(AuctionSort.DATE_ASC);
  });
});
