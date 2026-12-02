// The stored form of a saved filter (BR-007-10: reapply exactly what was saved): every SPEC-005
// criterion round-trips, money and discount as Decimal128, and a document written before those
// fields (or with a list as one text) still reads.
import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { Decimal } from '../common/money/money.js';
import { PaymentMethod } from '../auctions/domain/detail-data.js';
import { AuctionSort } from '../auctions/domain/search.js';
import type { FilterData } from './interfaces/saved-filter.interface.js';
import { fromStoredFilterData, toStoredFilterData } from './saved-filters.mapper.js';

const EVERY: FilterData = {
  state: 'SP',
  city: ['Campinas'],
  neighborhood: ['Centro'],
  propertyType: ['Casa'],
  modality: ['SFI_AUCTION'],
  paymentMethods: [PaymentMethod.FGTS],
  occupancy: 'OCCUPIED',
  minPrice: new Decimal('50000.10'),
  maxPrice: new Decimal('300000'),
  minDiscount: new Decimal('39.9'),
  sort: AuctionSort.PRICE_ASC,
};

describe('saved filter mapper', () => {
  it('writes the bounds and the discount as Decimal128 and reads every field back', () => {
    const stored = toStoredFilterData(EVERY);

    expect(stored.minPrice).toBeInstanceOf(Types.Decimal128);
    expect(stored.maxPrice).toBeInstanceOf(Types.Decimal128);
    expect(stored.minDiscount).toEqual(Types.Decimal128.fromString('39.9'));
    expect(fromStoredFilterData(stored)).toEqual(EVERY);
  });

  it('reads a filter saved before the SPEC-005 fields as it was', () => {
    expect(
      fromStoredFilterData({
        state: 'RN',
        city: ['Natal'],
        modality: ['Venda Direta'],
        minPrice: null,
        maxPrice: Types.Decimal128.fromString('250000.5'),
      }),
    ).toEqual({
      state: 'RN',
      city: ['Natal'],
      modality: ['Venda Direta'],
      maxPrice: new Decimal('250000.5'),
    });
  });

  it('reads a list stored as one text as a one-item list', () => {
    expect(fromStoredFilterData({ city: 'Natal', neighborhood: 'Ponta Negra' })).toEqual({
      city: ['Natal'],
      neighborhood: ['Ponta Negra'],
    });
  });

  it('reads a filter stored with no criteria path as empty, and drops keys nobody wrote through the API', () => {
    expect(fromStoredFilterData(undefined)).toEqual({});
    expect(fromStoredFilterData({ state: 'SP', $where: '1' } as never)).toEqual({ state: 'SP' });
  });
});
