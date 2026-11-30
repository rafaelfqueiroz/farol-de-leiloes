import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import DataTable, { type DataColumn, type DataTableProps } from './DataTable';
import Pager from './Pager';

// DS-17: what the SPEC-004 frame added to the system, with the real theme in both schemes and the
// real catalogue (TS-19). jsdom applies no container query, so the cards are the visible layout.
interface Row {
  id: string;
  name: string;
  total: number;
  why: string | null;
}

const rows: Row[] = [
  { id: '1', name: 'Dia Um', total: 3, why: 'Motivo ficticio' },
  { id: '2', name: 'Dia Dois', total: 5, why: null },
];

const columns: DataColumn<Row>[] = [
  { id: 'name', header: 'Dia', headerNote: 'em Brasília', cell: (row) => row.name, width: 13 },
  { id: 'total', header: 'Total', cell: (row) => row.total, align: 'right' },
];

const table = (over: Partial<DataTableProps<Row>> = {}) => (
  <DataTable
    caption="Dias"
    columns={columns}
    rows={rows}
    rowKey={(row) => row.id}
    renderCard={(row) => <span>{row.name}</span>}
    cardLabel={(row) => `Cartão ${row.name}`}
    wide={{ regionLabel: 'Lista de dias' }}
    rowDetail={(row) => row.why}
    footer={<p>rodapé da tabela</p>}
    cardsFooter={<p>rodapé dos cartões</p>}
    {...over}
  />
);

describe('DataTable, wide (DS-13)', () => {
  it.each(['light', 'dark'] as const)(
    'scrolls in its own named region, with a row header and the detail under its row (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(table(), { scheme });

      const region = screen.getByRole('region', { name: 'Lista de dias', hidden: true });
      expect(region).toHaveAttribute('tabindex', '0');
      const grid = within(region).getByRole('table', { name: 'Dias', hidden: true });
      expect(
        within(grid)
          .getAllByRole('columnheader', { hidden: true })
          .map((header) => header.textContent),
      ).toEqual(['Diaem Brasília', 'Total']);
      expect(
        within(grid)
          .getAllByRole('rowheader', { hidden: true })
          .map((header) => header.textContent),
      ).toEqual(['Dia Um', 'Dia Dois']);
      const detail = within(grid).getByRole('cell', { name: 'Motivo ficticio', hidden: true });
      expect(detail).toHaveAttribute('colspan', '2');
      // one detail row only: the second record has none
      expect(within(grid).getAllByRole('row', { hidden: true })).toHaveLength(4);
      expect(screen.getByRole('listitem', { name: 'Cartão Dia Um' })).toBeVisible();
      expect(screen.getByText('rodapé dos cartões')).toBeVisible();
      expect(screen.getByText('rodapé da tabela')).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('shows what heads the cards with the cards, outside the table', () => {
    renderWithProviders(table({ cardsHeader: <p>cabeçalho dos cartões</p> }));

    const head = screen.getByText('cabeçalho dos cartões');
    const list = screen.getByRole('list', { name: 'Dias' });
    expect(head).toBeVisible();
    expect(head.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      screen.getByRole('region', { name: 'Lista de dias', hidden: true }),
    ).not.toContainElement(head);
  });

  it('needs no detail and no footers', () => {
    renderWithProviders(table({ rowDetail: undefined, footer: undefined, cardsFooter: undefined }));

    expect(screen.getAllByRole('row', { hidden: true })).toHaveLength(3);
    expect(screen.queryByText(/rodapé/)).not.toBeInTheDocument();
  });

  it.each(['light', 'dark'] as const)(
    'DS-19: loading keeps the headings, shows skeletons and says so, and passes axe (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(
        table({ rows: [], loading: { label: 'Carregando dias', rows: 3, cards: 2 } }),
        { scheme },
      );

      expect(screen.getByRole('status')).toHaveTextContent('Carregando dias');
      expect(screen.getAllByRole('columnheader', { hidden: true })).toHaveLength(2);
      expect(screen.queryByRole('list')).not.toBeInTheDocument();
      expect(container.querySelectorAll('.MuiSkeleton-root')).toHaveLength(3 * 5 + 2 * 4);
      expect(await axe(container)).toHaveNoViolations();
    },
  );
});

describe('Pager, numbered', () => {
  it.each(['light', 'dark'] as const)(
    'names every page in pt-BR, marks the current one and goes to any (%s)',
    async (scheme) => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      const { container } = renderWithProviders(
        <Pager numbered page={2} pageCount={5} summary="21–40 de 87" onChange={onChange} />,
        { scheme },
      );

      const nav = screen.getByRole('navigation', { name: 'Navegação por páginas' });
      expect(screen.getByText('21–40 de 87')).toBeVisible();
      expect(within(nav).getByRole('button', { name: 'Página 2' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await user.click(within(nav).getByRole('button', { name: 'Ir para a página 5' }));
      await user.click(within(nav).getByRole('button', { name: 'Página anterior' }));
      await user.click(within(nav).getByRole('button', { name: 'Próxima página' }));
      expect(onChange.mock.calls).toEqual([[5], [1], [3]]);
      expect(await axe(container)).toHaveNoViolations();
    },
  );
});
