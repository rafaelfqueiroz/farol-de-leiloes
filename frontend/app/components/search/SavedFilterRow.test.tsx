import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { axe, renderWithProviders as render } from '@/test/render';
import SavedFilterRow from './SavedFilterRow';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// SPEC-007 BR-007-10..12 (frame s9): name, the values, the order and the day it was saved, and the
// three actions.
const FILTER: SavedFilter = {
  _id: 'f1',
  name: 'Ponta Negra casas',
  filters: {
    state: 'RN',
    city: ['Natal'],
    neighborhood: ['Ponta Negra'],
    propertyType: ['Casa'],
    sort: 'price_asc',
  },
  // 22:30 in Brasília on 02/11/2026 is already 03/11 in UTC: the day shown is Brasília's (DS-26, DS-29)
  createdAt: '2026-11-03T01:30:00.000Z',
  updatedAt: '2026-11-20T12:00:00.000Z',
};

describe('SavedFilterRow', () => {
  it.each(['light', 'dark'] as const)(
    'shows the name, the values, the order and the day it was saved, and passes axe (%s)',
    async (scheme) => {
      const { container } = render(
        <SavedFilterRow filter={FILTER} onRename={vi.fn()} onDelete={vi.fn()} />,
        { scheme },
      );

      const row = screen.getByRole('article', { name: 'Ponta Negra casas' });
      expect(
        within(row).getByRole('heading', { level: 2, name: 'Ponta Negra casas' }),
      ).toBeVisible();
      expect(
        within(row).getByText('Estado: RN · Cidade: Natal · Bairro: Ponta Negra · Tipo: Casa'),
      ).toBeVisible();
      expect(row).toHaveTextContent('Ordem: Lance mínimo (menor primeiro) · salvo em 02/11/2026');
      expect(row.querySelector('time')).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('"Ver imóveis" is a link to the search that applies the filter', () => {
    render(<SavedFilterRow filter={FILTER} onRename={vi.fn()} onDelete={vi.fn()} />);

    expect(screen.getByRole('link', { name: 'Ver imóveis: Ponta Negra casas' })).toHaveAttribute(
      'href',
      '/search?state=RN&city=Natal&neighborhood=Ponta+Negra&propertyType=Casa&sort=price_asc',
    );
  });

  it('asks to rename and to delete this filter', async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    const onDelete = vi.fn();
    render(<SavedFilterRow filter={FILTER} onRename={onRename} onDelete={onDelete} />);

    await user.click(screen.getByRole('button', { name: 'Renomear: Ponta Negra casas' }));
    await user.click(screen.getByRole('button', { name: 'Excluir: Ponta Negra casas' }));

    expect(onRename).toHaveBeenCalledWith(FILTER);
    expect(onDelete).toHaveBeenCalledWith(FILTER);
  });

  it('leaves the order out when it was saved without one, and says every property for no value', () => {
    render(
      <SavedFilterRow filter={{ ...FILTER, filters: {} }} onRename={vi.fn()} onDelete={vi.fn()} />,
    );

    const row = screen.getByRole('article', { name: 'Ponta Negra casas' });
    expect(within(row).getByText('Todos os imóveis')).toBeVisible();
    expect(row).not.toHaveTextContent('Ordem');
    expect(row).toHaveTextContent('Salvo em 02/11/2026');
  });
});
