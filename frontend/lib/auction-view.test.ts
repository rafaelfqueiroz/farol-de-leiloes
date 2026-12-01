import { describe, expect, it } from 'vitest';
import type { AuctionRecord } from './auction';
import {
  detailsPending,
  expenseState,
  forSale,
  formatDiscount,
  occupancyState,
  paymentState,
  propertyTitle,
  roundStatus,
} from './auction-view';

describe('three-state fields (BR-004-15, BR-005-22)', () => {
  it('null is unknown, [] is "Caixa published none", a list is the values', () => {
    expect(paymentState({ paymentMethods: null })).toEqual({ kind: 'unknown' });
    expect(paymentState({ paymentMethods: [] })).toEqual({ kind: 'none' });
    expect(paymentState({ paymentMethods: ['FGTS'] })).toEqual({
      kind: 'value',
      value: ['FGTS'],
    });
    expect(expenseState({ expenseRules: null })).toEqual({ kind: 'unknown' });
    expect(expenseState({ expenseRules: [] })).toEqual({ kind: 'none' });
    const rules = [{ type: 'Condomínio', description: 'Pago pelo comprador' }];
    expect(expenseState({ expenseRules: rules })).toEqual({ kind: 'value', value: rules });
  });

  it('occupancy null is unknown, never "unoccupied"', () => {
    expect(occupancyState({ occupancy: null })).toEqual({ kind: 'unknown' });
    expect(occupancyState({ occupancy: 'OCCUPIED' })).toEqual({ kind: 'value', value: 'OCCUPIED' });
  });

  it('details are pending until they were collected', () => {
    expect(detailsPending({ detailsCollectedAt: null })).toBe(true);
    expect(detailsPending({ detailsCollectedAt: '2026-12-01T10:00:00.000Z' })).toBe(false);
  });
});

describe('roundStatus', () => {
  it('follows the server flags, not a clock', () => {
    expect(roundStatus({ current: true, past: false })).toBe('current');
    expect(roundStatus({ current: false, past: true })).toBe('past');
    expect(roundStatus({ current: false, past: false })).toBe('upcoming');
  });
});

describe('forSale and formatDiscount', () => {
  it('forSale is the server active flag', () => {
    expect(forSale({ active: true })).toBe(true);
    expect(forSale({ active: false })).toBe(false);
  });

  it('formats the discount in pt-BR and keeps unknown as null', () => {
    expect(formatDiscount({ discountPercent: '25.00' })).toBe('25,0%');
    expect(formatDiscount({ discountPercent: '-5.50' })).toBe('-5,5%');
    expect(formatDiscount({ discountPercent: null })).toBeNull();
  });
});

describe('propertyTitle', () => {
  const base: Pick<AuctionRecord, 'code' | 'title' | 'propertyType' | 'address'> = {
    code: '123',
    title: 'Título da Caixa',
    propertyType: 'Casa',
    address: { city: 'Natal', state: 'RN' },
  };

  it('uses the type and the place', () => {
    expect(propertyTitle(base)).toBe('Casa em Natal/RN');
  });

  it('does not invent a type: falls back to the Caixa title, then the place, then the code', () => {
    expect(propertyTitle({ ...base, propertyType: null })).toBe('Título da Caixa');
    expect(propertyTitle({ ...base, propertyType: null, title: null })).toBe('Imóvel em Natal/RN');
    expect(propertyTitle({ ...base, propertyType: null, title: null, address: null })).toBe(
      'Imóvel 123',
    );
  });
});
