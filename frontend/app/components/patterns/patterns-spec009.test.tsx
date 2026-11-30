import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import CountedTextField from './CountedTextField';
import DataTable from './DataTable';
import ExplainedCheckbox from './ExplainedCheckbox';
import KeyFactsGrid from './KeyFactsGrid';
import Pager from './Pager';
import PlainText from './PlainText';
import Toast from './Toast';

// DS-17: the parts the SPEC-009 frames added to the system, with the real theme in both schemes and
// the real catalogue (TS-19).
describe('DataTable (DS-13)', () => {
  const rows = [{ id: '1', name: 'Conta Ficticia' }];
  const table = (
    <DataTable
      caption="Contas encontradas"
      columns={[{ id: 'name', header: 'Nome', cell: (row) => row.name, width: 20 }]}
      rows={rows}
      rowKey={(row) => row.id}
      renderCard={(row) => <span>{row.name}</span>}
      cardLabel={(row) => `Conta ${row.name}`}
    />
  );

  it.each(['light', 'dark'] as const)(
    'gives the same records as a named table and as a named list of cards, and passes axe (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(table, { scheme });

      // jsdom applies no media query: both are in the document, the browser displays one
      const grid = screen.getByRole('table', { name: 'Contas encontradas', hidden: true });
      expect(within(grid).getByRole('columnheader', { hidden: true })).toHaveTextContent('Nome');
      expect(within(grid).getByRole('cell', { hidden: true })).toHaveTextContent('Conta Ficticia');
      const cards = screen.getByRole('list', { name: 'Contas encontradas' });
      expect(within(cards).getByRole('listitem', { name: 'Conta Conta Ficticia' })).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );
});

describe('Pager', () => {
  it.each(['light', 'dark'] as const)(
    'names the range and the page, and moves one page at a time (%s)',
    async (scheme) => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      const { container } = renderWithProviders(
        <Pager page={2} pageCount={3} summary="21 a 40 de 41" onChange={onChange} />,
        { scheme },
      );

      expect(screen.getByRole('navigation', { name: 'Navegação por páginas' })).toHaveTextContent(
        'Página 2 de 3',
      );
      expect(screen.getByText('21 a 40 de 41')).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Página anterior' }));
      await user.click(screen.getByRole('button', { name: 'Próxima página' }));
      expect(onChange.mock.calls).toEqual([[1], [3]]);
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('stops at both ends', () => {
    renderWithProviders(<Pager page={1} pageCount={1} summary="1 de 1" onChange={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Página anterior' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Próxima página' })).toBeDisabled();
  });
});

describe('CountedTextField', () => {
  function Host({ error }: { error?: string }) {
    const [value, setValue] = useState('');
    return (
      <CountedTextField
        label="Assunto"
        value={value}
        max={5}
        help="De 3 a 5 caracteres."
        errorText={error}
        onChange={(event) => setValue(event.target.value)}
      />
    );
  }

  it.each(['light', 'dark'] as const)(
    'counts what is typed, never cuts it, and describes the field with the help (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      const { container } = renderWithProviders(<Host />, { scheme });
      const field = screen.getByRole('textbox', { name: 'Assunto' });

      expect(field).toHaveAccessibleDescription(/De 3 a 5 caracteres\..*0 de 5/);
      await user.type(field, 'abcdefg');

      expect(field).toHaveValue('abcdefg');
      expect(screen.getByText('7 de 5')).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('shows the error in place of the help and announces it', () => {
    renderWithProviders(<Host error="Muito curto." />);

    expect(screen.getByRole('alert')).toHaveTextContent('Muito curto.');
    expect(screen.queryByText('De 3 a 5 caracteres.')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('ExplainedCheckbox', () => {
  it.each(['light', 'dark'] as const)(
    'starts as the caller says, describes itself with the facts and toggles (%s)',
    async (scheme) => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      const { container } = renderWithProviders(
        <ExplainedCheckbox
          checked={false}
          onChange={onChange}
          label="Permitir"
          note="Opcional."
          explanationTitle="O que isso permite"
          explanation={['Só olhar.', 'Nunca alterar.']}
        />,
        { scheme },
      );
      const box = screen.getByRole('checkbox', { name: 'Permitir' });

      expect(box).not.toBeChecked();
      expect(box).toHaveAccessibleDescription(/Opcional\..*Só olhar\..*Nunca alterar\./);
      await user.click(screen.getByText('Permitir'));
      expect(onChange).toHaveBeenCalledWith(true);
      expect(await axe(container)).toHaveNoViolations();
    },
  );
});

describe('PlainText (BR-009-11)', () => {
  it('shows markup as characters and creates no element from it', () => {
    const typed = '<b>teste</b><script>alert(1)</script>\n[link](https://example.test)';
    const { container } = renderWithProviders(<PlainText text={typed} />);

    expect(container.querySelector('p')?.textContent).toBe(typed);
    expect(container.querySelector('b, script, a')).toBeNull();
  });
});

describe('Toast', () => {
  it('announces the confirmation politely and closes', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    const { baseElement } = renderWithProviders(
      <Toast message="Conta reativada." onClose={onClose} />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Conta reativada.');
    await user.click(within(screen.getByRole('status')).getByRole('button'));
    expect(onClose).toHaveBeenCalled();
    expect(baseElement).toBeTruthy();
  });

  it('shows nothing without a message', () => {
    renderWithProviders(<Toast message={null} onClose={vi.fn()} />);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('KeyFactsGrid ruled (SPEC-009 frames)', () => {
  it.each([1, 2] as const)('keeps the definition list with %s column(s)', async (columns) => {
    const { container } = renderWithProviders(
      <KeyFactsGrid
        variant="ruled"
        columns={columns}
        facts={[{ id: 'name', label: 'Nome', value: 'Conta Ficticia' }]}
      />,
    );

    expect(screen.getByRole('term')).toHaveTextContent('Nome');
    expect(screen.getByRole('definition')).toHaveTextContent('Conta Ficticia');
    expect(await axe(container)).toHaveNoViolations();
  });
});
