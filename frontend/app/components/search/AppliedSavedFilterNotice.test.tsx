import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { axe, renderWithProviders as render } from '@/test/render';
import AppliedSavedFilterNotice from './AppliedSavedFilterNotice';

const filter = (filters: SavedFilter['filters']): SavedFilter => ({
  _id: 'f1',
  name: 'Ponta Negra casas',
  filters,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
});

describe('AppliedSavedFilterNotice (SPEC-007 frame s7)', () => {
  it.each(['light', 'dark'] as const)(
    'names the filter and the saved neighborhood that stays applied when nothing is found (%s)',
    async (scheme) => {
      const { container } = render(
        <AppliedSavedFilterNotice
          filter={filter({ state: 'RN', city: ['Natal'], neighborhood: ['Ponta Negra'] })}
          total={0}
        />,
        { scheme },
      );

      expect(screen.getByText('Filtro “Ponta Negra casas” aplicado')).toBeVisible();
      expect(
        screen.getByText(
          'Mantivemos Ponta Negra como foi salvo. Hoje o bairro não tem imóveis ativos, então a busca não foi ampliada para Natal inteira.',
        ),
      ).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('does not name a neighborhood when there are several, or none', () => {
    render(
      <AppliedSavedFilterNotice
        filter={filter({ state: 'RN', city: ['Natal', 'Parnamirim'] })}
        total={0}
      />,
    );

    expect(screen.getByText(/nenhum imóvel ativo combina com eles/)).toBeVisible();
  });
});
