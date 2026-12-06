import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Providers } from '@/test/render';
import { useSavedFilterSummary } from './saved-filter-summary';

// SPEC-007 BR-007-10, BR-007-12: the summary says what applying the filter asks for, worded as the
// search's own chips (DS-28), from the values alone.
function summaries() {
  return renderHook(() => useSavedFilterSummary(), { wrapper: Providers }).result.current;
}

describe('useSavedFilterSummary', () => {
  it('lists every value that is set, in the order of the chips', () => {
    expect(
      summaries().summary({
        state: 'RN',
        city: ['Natal'],
        neighborhood: ['Ponta Negra'],
        propertyType: ['Casa'],
        modality: ['SFI_AUCTION'],
        paymentMethods: ['FGTS'],
        occupancy: 'UNOCCUPIED',
        minPrice: '100000.00',
        maxPrice: '150000.00',
        minDiscount: '40.00',
        sort: 'price_asc',
      }),
    ).toBe(
      'Estado: RN · Cidade: Natal · Bairro: Ponta Negra · Tipo: Casa · Modalidade: Leilão SFI · ' +
        'Pagamento: FGTS · Ocupação: Desocupado · Desconto mínimo: 40% · ' +
        'Lance mínimo atual: a partir de R$\u00a0100.000,00 · Lance mínimo atual: até R$\u00a0150.000,00',
    );
  });

  it('says it is every property when no value is set', () => {
    expect(summaries().summary({ sort: 'date_asc' })).toBe('Todos os imóveis');
    expect(summaries().summary({})).toBe('Todos os imóveis');
  });

  it('shows what applying would apply: a value the search refuses is not listed, one it no longer offers is', () => {
    expect(
      summaries().summary({
        state: 'RN',
        city: ['Natal'],
        neighborhood: ['Ponta Negra'],
        modality: ['AUCTION_LEGACY'],
        minDiscount: '45.00',
      }),
    ).toBe('Estado: RN · Cidade: Natal · Bairro: Ponta Negra');
  });

  it('names the sort it was saved with, and none when it has none or an unknown one', () => {
    expect(summaries().sortLabel({ sort: 'price_asc' })).toBe('Lance mínimo (menor primeiro)');
    expect(summaries().sortLabel({})).toBeNull();
    expect(summaries().sortLabel({ sort: 'vintage' })).toBeNull();
  });
});
