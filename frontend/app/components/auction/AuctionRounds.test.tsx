import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AuctionRound } from '@/lib/auction';
import { axe, renderWithProviders } from '@/test/render';
import AuctionRounds from './AuctionRounds';

const FIRST: AuctionRound = {
  label: '1º Leilão',
  minimumPrice: '192622.00',
  date: '2026-12-10T13:00:00.000Z',
  current: false,
  past: true,
};
const SECOND: AuctionRound = {
  label: '2º Leilão',
  minimumPrice: '140000.00',
  date: '2026-12-22T13:00:00.000Z',
  current: true,
  past: false,
};
const THIRD: AuctionRound = {
  label: '3º Leilão',
  minimumPrice: null,
  date: null,
  current: false,
  past: false,
};

// SPEC-005 frame "Leilões do imóvel" (BR-005-19): every round with its minimum price and its date in
// Brasília time, the server's current round marked; AR-17 money strings; DS-29 dates through DateText.
describe('AuctionRounds', { timeout: 30_000 }, () => {
  it('lists every round with the server flags as state words, never colour alone (DS-10)', () => {
    renderWithProviders(<AuctionRounds rounds={[FIRST, SECOND, THIRD]} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Leilões' })).toBeVisible();
    const table = screen.getByRole('table', { hidden: true });
    const found = within(table).getAllByRole('row', { hidden: true });
    const rows = (index: number) => found[index] as HTMLElement;
    // header + three rounds
    expect(found).toHaveLength(4);
    expect(within(rows(1)).getByText('1º Leilão')).toBeInTheDocument();
    expect(within(rows(1)).getByText('R$ 192.622,00')).toBeInTheDocument();
    expect(within(rows(1)).getByText('10/12/2026 10:00')).toBeInTheDocument();
    expect(within(rows(1)).getByText('Encerrado')).toBeInTheDocument();
    expect(within(rows(2)).getByText('Atual')).toBeInTheDocument();
    expect(within(rows(3)).getByText('Próximo')).toBeInTheDocument();
  });

  it('says the zone once and shows an open-ended round and an unknown price as such', () => {
    renderWithProviders(<AuctionRounds rounds={[THIRD]} />);

    expect(screen.getAllByText('Horário de Brasília.').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Sem data de encerramento').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Não informado').length).toBeGreaterThan(0);
    expect(screen.queryByText(/R\$ 0,00/)).not.toBeInTheDocument();
  });

  it('says "Ainda não disponível" while the rounds are unknown (BR-005-22)', () => {
    renderWithProviders(<AuctionRounds rounds={null} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Leilões' })).toBeVisible();
    expect(screen.getByText('Ainda não disponível')).toBeVisible();
    expect(screen.queryByRole('table', { hidden: true })).not.toBeInTheDocument();
  });

  it('keeps two rounds that share a label as two rows, with no duplicate-key warning', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      renderWithProviders(
        <AuctionRounds rounds={[SECOND, { ...SECOND, minimumPrice: '90000.00' }]} />,
      );

      const table = screen.getByRole('table', { hidden: true });
      // header + two rounds
      expect(within(table).getAllByRole('row', { hidden: true })).toHaveLength(3);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  // BR-005-22: the API sends `null` for unknown, never `[]`; if it ever did, an empty list is
  // Caixa's "Não informado" (AuctionDetail), not a table with headers and no rows.
  it('says "Não informado" for an empty list, with no table (BR-005-22)', () => {
    renderWithProviders(<AuctionRounds rounds={[]} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Leilões' })).toBeVisible();
    expect(screen.getByText('Não informado')).toBeVisible();
    expect(screen.queryByRole('table', { hidden: true })).not.toBeInTheDocument();
  });

  it('passes axe', async () => {
    const { container } = renderWithProviders(<AuctionRounds rounds={[FIRST, SECOND]} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
