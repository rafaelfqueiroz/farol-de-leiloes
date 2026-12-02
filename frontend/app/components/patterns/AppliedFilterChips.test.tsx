import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import AppliedFilterChips from './AppliedFilterChips';

function filters() {
  const state = vi.fn();
  const city = vi.fn();
  return {
    state,
    city,
    list: [
      { id: 'state', label: 'Estado: RN', onRemove: state },
      { id: 'city:Natal', label: 'Cidade: Natal', onRemove: city },
    ],
  };
}

describe('AppliedFilterChips', () => {
  it.each(['light', 'dark'] as const)(
    'is a labelled group of chips with a named remove each, and passes axe (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(
        <AppliedFilterChips filters={filters().list} onClear={vi.fn()} />,
        { scheme },
      );

      const group = screen.getByRole('group', { name: 'Filtros aplicados' });
      expect(
        within(group)
          .getAllByRole('button')
          .map((b) => b.getAttribute('aria-label') ?? b.textContent),
      ).toEqual(['Remover filtro Estado: RN', 'Remover filtro Cidade: Natal', 'Limpar filtros']);
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('removes the one chip that is clicked', async () => {
    const user = userEvent.setup();
    const { list, state, city } = filters();
    renderWithProviders(<AppliedFilterChips filters={list} onClear={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Remover filtro Cidade: Natal' }));

    expect(city).toHaveBeenCalledTimes(1);
    expect(state).not.toHaveBeenCalled();
  });

  it('removes a focused chip with Enter and with Backspace or Delete', async () => {
    const user = userEvent.setup();
    const { list, state, city } = filters();
    renderWithProviders(<AppliedFilterChips filters={list} onClear={vi.fn()} />);

    await user.tab();
    expect(screen.getByRole('button', { name: 'Remover filtro Estado: RN' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard('{Delete}');
    await user.tab();
    await user.keyboard('{Backspace}');

    expect(state).toHaveBeenCalledTimes(2);
    expect(city).toHaveBeenCalledTimes(1);
  });

  it('clears everything from "Limpar filtros"', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    renderWithProviders(<AppliedFilterChips filters={filters().list} onClear={onClear} />);

    await user.click(screen.getByRole('button', { name: 'Limpar filtros' }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('renders nothing without filters', () => {
    const { container } = renderWithProviders(
      <AppliedFilterChips filters={[]} onClear={vi.fn()} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
