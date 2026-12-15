// The stored form of a saved filter (BR-007-10: reapply exactly what was saved): every SPEC-005
// criterion round-trips, money and discount as Decimal128, and a document written before those
// fields (or with a list as one text) still reads.
import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { Decimal } from '../common/money/money.js';
import { PaymentMethod } from '../auctions/domain/detail-data.js';
import { AuctionSort } from '../auctions/domain/search.js';
import type { FilterData } from './interfaces/saved-filter.interface.js';
import {
  fromStoredAlerts,
  fromStoredFilterData,
  toStoredFilterData,
} from './saved-filters.mapper.js';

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

  // SC-10, BR-007-10, BR-010-08: a document written before the DTO existed may hold anything. A
  // value of the wrong type is dropped; any stored text is kept as saved (the export shows what is
  // held), and ListAuctionsQueryDto revalidates it before it becomes a query.
  it('SC-10: drops every stored value of the wrong type', () => {
    expect(
      fromStoredFilterData({
        state: { $gt: '' },
        city: { $ne: null },
        neighborhood: [{ $ne: 1 }, 7],
        propertyType: 5,
        modality: true,
        paymentMethods: [1, null],
        occupancy: { $ne: null },
        sort: 3,
      } as never),
    ).toEqual({});
  });

  it('BR-007-10: keeps any stored text as saved, even outside the search sets', () => {
    expect(fromStoredFilterData({ state: 'Rio Grande do Norte' })).toEqual({
      state: 'Rio Grande do Norte',
    });
    expect(
      fromStoredFilterData({ paymentMethods: ['NOPE'], occupancy: 'ANY', sort: 'x' } as never),
    ).toEqual({ paymentMethods: ['NOPE'], occupancy: 'ANY', sort: 'x' });
  });

  it('SC-10: drops the items of a list that are not text, keeps the texts', () => {
    expect(
      fromStoredFilterData({
        state: 'sp',
        city: ['Natal', { $ne: 1 }, 7],
        paymentMethods: ['FGTS', 'NOPE'],
        occupancy: 'OCCUPIED',
        sort: 'price_asc',
      } as never),
    ).toEqual({
      state: 'sp',
      city: ['Natal'],
      paymentMethods: ['FGTS', 'NOPE'],
      occupancy: 'OCCUPIED',
      sort: 'price_asc',
    });
  });

  // AR-17, DV-34: a stored amount that is not Decimal128 means the money migration was not run;
  // that is a fault to see, not a bound to drop.
  it('AR-17: refuses a stored price or discount that is not Decimal128', () => {
    expect(() => fromStoredFilterData({ minPrice: 100 } as never)).toThrow(TypeError);
    expect(() => fromStoredFilterData({ maxPrice: '5' } as never)).toThrow(TypeError);
    expect(() => fromStoredFilterData({ minDiscount: { $gt: 0 } } as never)).toThrow(TypeError);
  });
});

describe('the alert switch of a stored saved filter (SPEC-008 BR-008-14, AR-28 expand)', () => {
  const at = new Date('2026-03-10T12:00:00.000Z');

  it('BR-008-14: a document written before SPEC-008 reads as off, with no instant', () => {
    expect(fromStoredAlerts({})).toEqual({ alertsEnabled: false, alertsEnabledAt: null });
  });

  it('reads a stored true with its instant', () => {
    expect(fromStoredAlerts({ alertsEnabled: true, alertsEnabledAt: at })).toEqual({
      alertsEnabled: true,
      alertsEnabledAt: at,
    });
  });

  it('reads a stored true with no (or a malformed) instant as on with a null instant', () => {
    expect(fromStoredAlerts({ alertsEnabled: true })).toEqual({
      alertsEnabled: true,
      alertsEnabledAt: null,
    });
    expect(fromStoredAlerts({ alertsEnabled: true, alertsEnabledAt: 'yesterday' })).toEqual({
      alertsEnabled: true,
      alertsEnabledAt: null,
    });
  });

  it('only a stored true turns alerts on (SC-10: a text or an object does not), and off hides the instant', () => {
    for (const value of ['true', 1, {}, null, false]) {
      expect(fromStoredAlerts({ alertsEnabled: value, alertsEnabledAt: at })).toEqual({
        alertsEnabled: false,
        alertsEnabledAt: null,
      });
    }
  });
});
