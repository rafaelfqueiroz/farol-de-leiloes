import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { spacingUnit } from '@/app/theme/tokens';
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

  it('removes the one chip whose x is clicked, and nothing from a tap on its text', async () => {
    const user = userEvent.setup();
    const { list, state, city } = filters();
    renderWithProviders(<AppliedFilterChips filters={list} onClear={vi.fn()} />);

    await user.click(screen.getByText('Cidade: Natal'));
    expect(city).not.toHaveBeenCalled();

    const chip = screen.getByRole('button', { name: 'Remover filtro Cidade: Natal' });
    await user.click(chip.querySelector('.MuiChip-deleteIcon') as Element);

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

  it('gives the x a 44 px target and the rows a gap that keeps neighbours apart (DS-16)', () => {
    renderWithProviders(<AppliedFilterChips filters={filters().list} onClear={vi.fn()} />);

    // jsdom's computed style drops calc() and row-gap: read the declarations of the element's
    // emotion classes, where spacing is calc(N * var(--mui-spacing))
    const declared = (element: Element, property: string) => {
      const css = Array.from(document.querySelectorAll('style'))
        .map((style) => style.textContent ?? '')
        .join('');
      const classes = (element.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter((name) => name.startsWith('css-'));
      // the last declaration of the property in the element's own rules wins
      const found = classes.flatMap((name) => {
        const body = new RegExp(`\\.${name}\\{([^}]*)\\}`, 'g');
        return Array.from(css.matchAll(body)).flatMap((rule) =>
          Array.from((rule[1] ?? '').matchAll(new RegExp(`(?:^|;)${property}:([^;]+)`, 'g'))).map(
            (match) => match[1] ?? '',
          ),
        );
      });
      return found.at(-1) ?? '';
    };
    const px = (length: string) => {
      const units = /^calc\(([\d.]+) \* var/.exec(length);
      return units ? Number(units[1]) * spacingUnit : parseFloat(length);
    };

    const x = screen
      .getByRole('button', { name: 'Remover filtro Estado: RN' })
      .querySelector('.MuiChip-deleteIcon') as Element;
    expect(px(declared(x, 'width')) + 2 * px(declared(x, 'padding'))).toBe(44);
    expect(px(declared(x, 'height')) + 2 * px(declared(x, 'padding'))).toBe(44);
    // 36 px chip, 44 px target: it reaches 4 px past the chip, so rows need 8 px or more
    const group = screen.getByRole('group', { name: 'Filtros aplicados' });
    expect(px(declared(group, 'row-gap'))).toBeGreaterThanOrEqual(8);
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
