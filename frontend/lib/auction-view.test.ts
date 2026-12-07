import { describe, expect, it } from 'vitest';
import type { AuctionRecord } from './auction';
import {
  cardHeading,
  detailsPending,
  expenseState,
  forSale,
  hasDiscount,
  formatDiscount,
  modalityOf,
  occupancyState,
  paymentState,
  propertyTitle,
  reminderDates,
  addressLineOf,
  formatZipcode,
  roundStatus,
  safeHttpUrl,
  safeHttpsUrl,
  caixaListingUrl,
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

  // The backend filters and sorts on the discount rounded to two places, so a figure shown rounded
  // to one place could read 40,0% for 39.96 under a "40% or more" filter: the tenth is cut, not rounded.
  it.each([
    ['39.96', '39,9%'], // 39.9|6 -> cut after the tenth
    ['40.00', '40,0%'],
    ['25.04', '25,0%'], // 25.0|4
    ['0.99', '0,9%'], // 0.9|9
    ['-0.04', '0,0%'], // -0.0|4 is zero, never "-0,0%"
    ['-5.59', '-5,5%'],
  ])('shows %s as %s, truncated to one place', (value, shown) => {
    expect(formatDiscount({ discountPercent: value })).toBe(shown);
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

describe('cardHeading', () => {
  const base: Pick<AuctionRecord, 'code' | 'title' | 'propertyType' | 'address'> = {
    code: '123',
    title: 'Título da Caixa',
    propertyType: 'Casa',
    address: { neighborhood: 'Ponta Negra', city: 'Natal', state: 'RN' },
  };

  it('heads with the type and the neighbourhood and puts the place below', () => {
    expect(cardHeading(base)).toEqual({ title: 'Casa em Ponta Negra', place: 'Natal/RN' });
  });

  it('without a neighbourhood the heading is propertyTitle and the place is not repeated', () => {
    const address = { city: 'Natal', state: 'RN' };
    expect(cardHeading({ ...base, address })).toEqual({ title: 'Casa em Natal/RN', place: null });
  });

  it('without a type keeps the Caixa title and still shows the place', () => {
    expect(cardHeading({ ...base, propertyType: null })).toEqual({
      title: 'Título da Caixa',
      place: 'Natal/RN',
    });
  });

  it('has no place line when the address is unknown', () => {
    expect(cardHeading({ ...base, propertyType: null, title: null, address: null })).toEqual({
      title: 'Imóvel 123',
      place: null,
    });
  });
});

describe('safeHttpUrl', () => {
  it.each([
    ['https://venda-imoveis.caixa.gov.br/x?a=1', 'https://venda-imoveis.caixa.gov.br/x?a=1'],
    ['http://example.com/doc.pdf', 'http://example.com/doc.pdf'],
    ['javascript:alert(1)', null],
    ['https://venda-imoveis.caixa.gov.br@evil.example/', null],
    ['https://user:pw@example.com/doc.pdf', null],
    ['https:example.com', 'https://example.com/'],
    ['https://example.com', 'https://example.com/'],
    ['data:text/html,<b>x</b>', null],
    ['not a url', null],
    ['', null],
    [null, null],
    [undefined, null],
  ])('%s -> %s', (input, expected) => {
    expect(safeHttpUrl(input)).toBe(expected);
  });
});

describe('safeHttpsUrl', () => {
  it.each([
    ['https://example.com/doc.pdf?x=1', 'https://example.com/doc.pdf?x=1'],
    ['https://example.com', 'https://example.com/'],
    ['http://example.com/doc.pdf', null],
    ['javascript:alert(1)', null],
    ['https://example.com@evil.example/', null],
    ['https://user:pw@example.com/doc.pdf', null],
    ['data:text/html,<b>x</b>', null],
    ['not a url', null],
    ['', null],
    [null, null],
    [undefined, null],
  ])('%s -> %s', (input, expected) => {
    expect(safeHttpsUrl(input)).toBe(expected);
  });
});

describe('caixaListingUrl', () => {
  it.each([
    [
      'https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnimovel=1',
      'https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnimovel=1',
    ],
    ['https://evil.example/x', null],
    ['https://venda-imoveis.caixa.gov.br.evil.example/x', null],
    ['https://venda-imoveis.caixa.gov.br@evil.example/', null],
    ['https://user:pw@venda-imoveis.caixa.gov.br/x', null],
    ['http://venda-imoveis.caixa.gov.br/x', null],
    ['https://venda-imoveis.caixa.gov.br:8443/x', null],
    ['javascript:alert(1)', null],
    ['', null],
    [null, null],
    [undefined, null],
  ])('%s -> %s', (input, expected) => {
    expect(caixaListingUrl(input)).toBe(expected);
  });
});

describe('hasDiscount', () => {
  it.each([
    ['25.00', true],
    ['0.10', true],
    ['0.04', false],
    ['0.00', false],
    ['-5.00', false],
    [null, false],
  ])('%s -> %s', (discountPercent, expected) => {
    expect(hasDiscount({ discountPercent })).toBe(expected);
  });
});

describe('modalityOf', () => {
  // the modality is the one thing the phases still tell; prices and dates come from the round fields
  it('reads the current phase, then the last one, and is null with none', () => {
    const phase = (modality: 'SFI_AUCTION' | 'ONLINE_SALES') => ({ modality });
    expect(
      modalityOf({
        currentPhase: phase('ONLINE_SALES'),
        phases: [phase('SFI_AUCTION'), phase('ONLINE_SALES')],
      }),
    ).toBe('ONLINE_SALES');
    expect(modalityOf({ currentPhase: null, phases: [phase('SFI_AUCTION')] })).toBe('SFI_AUCTION');
    expect(modalityOf({ currentPhase: null, phases: [] })).toBeNull();
  });
});

// SPEC-007 BR-007-13: a reminder is for a date of the property that has not passed
describe('reminderDates', () => {
  const round = (label: string, date: string | null, past = false) => ({
    label,
    minimumPrice: null,
    date,
    current: false,
    past,
  });

  it('keeps the rounds with a date that has not passed, as a label and an instant', () => {
    expect(
      reminderDates({
        rounds: [
          round('1º Leilão', '2026-11-10T13:00:00.000Z', true),
          round('2º Leilão', '2027-03-09T13:00:00.000Z'),
        ],
      }),
    ).toEqual([{ label: '2º Leilão', date: '2027-03-09T13:00:00.000Z' }]);
  });

  it('has nothing for an open-ended round: there is no date to count back from', () => {
    expect(reminderDates({ rounds: [round('Venda direta', null)] })).toEqual([]);
  });

  it('has nothing when the rounds are unknown', () => {
    expect(reminderDates({ rounds: null })).toEqual([]);
  });
});

describe('formatZipcode (BR-005-18)', () => {
  it('puts the hyphen into eight digits and leaves a stored NNNNN-NNN as it is', () => {
    expect(formatZipcode('59000000')).toBe('59000-000');
    expect(formatZipcode('59000-000')).toBe('59000-000');
    expect(formatZipcode(' 59000000 ')).toBe('59000-000');
  });

  it('leaves what is not a zip code of eight digits as published, trimmed', () => {
    expect(formatZipcode('5900')).toBe('5900');
    expect(formatZipcode('S/N')).toBe('S/N');
  });
});

describe('addressLineOf (BR-005-18, BR-005-20, BR-005-22)', () => {
  it('has a null street and a null zip code without an address, never an "unknown" whole', () => {
    expect(addressLineOf({ address: null })).toEqual({ street: null, zipcode: null });
    expect(addressLineOf({ address: {} })).toEqual({ street: null, zipcode: null });
    expect(
      addressLineOf({ address: { city: 'Natal', state: 'RN', street: '  ', zipcode: '' } }),
    ).toEqual({ street: null, zipcode: null });
  });

  it('gives the street and the formatted zip code, with null for the part that is missing', () => {
    expect(addressLineOf({ address: { street: 'Rua A, 1', zipcode: '59000000' } })).toEqual({
      street: 'Rua A, 1',
      zipcode: '59000-000',
    });
    expect(addressLineOf({ address: { street: ' Rua A, 1 ' } })).toEqual({
      street: 'Rua A, 1',
      zipcode: null,
    });
    expect(addressLineOf({ address: { zipcode: '59000-000' } })).toEqual({
      street: null,
      zipcode: '59000-000',
    });
  });
});
