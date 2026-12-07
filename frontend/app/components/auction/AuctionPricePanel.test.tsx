import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AuctionRecord } from '@/lib/auction';
import { auctionRecord } from '@/test/auction-record';
import { axe, renderWithProviders } from '@/test/render';
import AuctionPricePanel from './AuctionPricePanel';

const LAST_UPDATE = '2026-12-01T10:42:00.000Z'; // 07:42 in Brasília
const LAST_SEEN = '2026-11-03T10:42:00.000Z'; // 07:42 in Brasília

function renderPanel(
  overrides: Partial<AuctionRecord> = {},
  scheme: 'light' | 'dark' = 'light',
  lastUpdate: string | null = LAST_UPDATE,
) {
  return renderWithProviders(
    <AuctionPricePanel
      auction={auctionRecord({
        detailsCollectedAt: '2026-11-30T09:00:00.000Z',
        detailsUrl: 'https://venda-imoveis.caixa.gov.br/imovel?hdnimovel=1444400000001',
        ...overrides,
      })}
      lastCollectedAt={LAST_SEEN}
      lastUpdate={lastUpdate}
    />,
    { scheme },
  );
}

// TS-19. SPEC-005 frame "Painel de preço" (BR-005-17..23, RNF-27).
describe('AuctionPricePanel', () => {
  it.each(['light', 'dark'] as const)(
    'shows an active property and passes axe (%s)',
    async (scheme) => {
      const { container } = renderPanel({}, scheme);

      const panel = screen.getByRole('complementary', { name: 'Preço e leilão' });
      expect(within(panel).getByText('Lance mínimo atual')).toBeVisible();
      expect(within(panel).getByText('R$ 187.500,00')).toBeVisible();
      expect(within(panel).getByText('25,0% de desconto')).toBeVisible();
      expect(within(panel).getByText('Avaliação')).toBeVisible();
      expect(within(panel).getByText('R$ 250.000,00')).toBeVisible();
      expect(within(panel).getByText('Modalidade')).toBeVisible();
      expect(within(panel).getByText('Leilão SFI')).toBeVisible();
      expect(within(panel).getByText('Leilão atual')).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('shows the current round with its Brasília date and time', () => {
    renderPanel({ currentRound: { label: '2º Leilão', date: '2026-12-22T13:00:00.000Z' } });

    expect(screen.getByText('22/12/2026 10:00').closest('dd')).toHaveTextContent(
      '2º Leilão · 22/12/2026 10:00 (horário de Brasília)',
    );
  });

  it('shows a round with no end date without inventing one', () => {
    renderPanel({ currentRound: { label: 'Venda Direta', date: null } });

    expect(screen.getByText('Venda Direta · sem data de encerramento')).toBeVisible();
  });

  it('says "Ainda não disponível" for the round when the details are not collected, and uses Caixa\'s list price', () => {
    renderPanel({ detailsCollectedAt: null, currentMinimumPrice: '192622.00', currentRound: null });

    expect(screen.getByText('Preço da lista da Caixa')).toBeVisible();
    expect(screen.queryByText('Lance mínimo atual')).not.toBeInTheDocument();
    expect(screen.getByText('R$ 192.622,00')).toBeVisible();
    expect(screen.getByText('Ainda não disponível')).toBeVisible();
    expect(screen.getByText('Leilão SFI')).toBeVisible();
  });

  const FIRST_ROUND = {
    label: '1º Leilão',
    minimumPrice: '192622.00',
    date: '2026-10-15T13:00:00.000Z',
    current: false,
    past: true,
  };
  const SECOND_ROUND = {
    label: '2º Leilão',
    minimumPrice: '140000.00',
    date: '2026-10-29T13:00:00.000Z',
    current: false,
    past: true,
  };

  it('shows the last round\'s own minimum next to "Último lance mínimo" when the property is no longer for sale (BR-005-23)', () => {
    renderPanel({
      active: false,
      currentMinimumPrice: '192622.00',
      discountPercent: '44.00',
      currentRound: null,
      rounds: [FIRST_ROUND, SECOND_ROUND],
    });

    const label = screen.getByText('Último lance mínimo');
    expect(label).toBeVisible();
    expect(label.parentElement).toHaveTextContent('R$ 140.000,00');
    expect(screen.queryByText('R$ 192.622,00')).not.toBeInTheDocument();
    expect(screen.queryByText('Lance mínimo atual')).not.toBeInTheDocument();
    expect(screen.getByText('Último leilão')).toBeVisible();
    expect(screen.getByText('29/10/2026 10:00').closest('dd')).toHaveTextContent(
      '2º Leilão · 29/10/2026 10:00 (horário de Brasília)',
    );
    expect(screen.getByText('44,0% de desconto')).toBeVisible();
  });

  it('chooses the round with the latest date, not the last one listed', () => {
    renderPanel({
      active: false,
      currentRound: null,
      rounds: [SECOND_ROUND, FIRST_ROUND],
    });

    expect(screen.getByText('29/10/2026 10:00').closest('dd')).toHaveTextContent('2º Leilão');
    expect(screen.getByText('Último lance mínimo').parentElement).toHaveTextContent(
      'R$ 140.000,00',
    );
  });

  it('ignores a round without a date unless none has one, then takes the last listed', () => {
    const open = { ...SECOND_ROUND, label: 'Venda Direta', date: null, minimumPrice: '90000.00' };
    renderPanel({ active: false, currentRound: null, rounds: [FIRST_ROUND, open] });
    expect(screen.getByText('15/10/2026 10:00').closest('dd')).toHaveTextContent('1º Leilão');
  });

  it('takes the last listed round when none has a date', () => {
    const undated = (label: string, minimumPrice: string) => ({
      ...FIRST_ROUND,
      label,
      date: null,
      minimumPrice,
    });
    renderPanel({
      active: false,
      currentRound: null,
      rounds: [undated('1º Leilão', '1.00'), undated('2º Leilão', '2.00')],
    });

    expect(screen.getByText('2º Leilão · sem data de encerramento')).toBeVisible();
    expect(screen.getByText('Último lance mínimo').parentElement).toHaveTextContent('R$ 2,00');
  });

  it('shows the list price under its own label when an off-sale property has no round', () => {
    renderPanel({
      active: false,
      currentMinimumPrice: '192622.00',
      currentRound: null,
      rounds: [],
    });

    expect(screen.getByText('Preço da lista da Caixa').parentElement).toHaveTextContent(
      'R$ 192.622,00',
    );
    expect(screen.queryByText('Último lance mínimo')).not.toBeInTheDocument();
  });

  it('shows the list price when the last round has no price', () => {
    renderPanel({
      active: false,
      currentMinimumPrice: '192622.00',
      currentRound: null,
      rounds: [{ ...SECOND_ROUND, minimumPrice: null }],
    });

    expect(screen.getByText('Preço da lista da Caixa')).toBeVisible();
    expect(screen.getByText('R$ 192.622,00')).toBeVisible();
  });

  it('keeps the server price and the current round for an off-sale property that still has one', () => {
    renderPanel({
      active: false,
      currentMinimumPrice: '150000.00',
      currentRound: { label: '2º Leilão', date: '2026-12-22T13:00:00.000Z' },
      rounds: [FIRST_ROUND, SECOND_ROUND],
    });

    expect(screen.getByText('Último lance mínimo').parentElement).toHaveTextContent(
      'R$ 150.000,00',
    );
    expect(screen.getByText('22/12/2026 10:00').closest('dd')).toHaveTextContent('2º Leilão');
  });

  it('shows the neutral badge off sale and the on-time one on sale', () => {
    const { unmount } = renderPanel({ active: false, currentRound: null, rounds: [SECOND_ROUND] });
    expect(screen.getByText('25,0% de desconto')).toHaveAttribute('data-status', 'cancelled');
    unmount();
    renderPanel();
    expect(screen.getByText('25,0% de desconto')).toHaveAttribute('data-status', 'onTime');
  });

  it('says "Preço da lista da Caixa" for a pending property that left sale and has no round', () => {
    renderPanel({ active: false, detailsCollectedAt: null, currentRound: null, rounds: null });

    expect(screen.getByText('Preço da lista da Caixa')).toBeVisible();
  });

  it('says "Ainda não disponível" for a missing modalidade', () => {
    renderPanel({ phases: [], currentPhase: null });

    expect(screen.getByText('Ainda não disponível')).toBeVisible();
  });

  it('cuts the discount instead of rounding it (BR-005-10)', () => {
    renderPanel({ discountPercent: '39.96' });

    expect(screen.getByText('39,9% de desconto')).toBeVisible();
  });

  it.each([
    ['unknown', null],
    ['zero', '0.00'],
    ['under a tenth, which shows as 0,0%', '0.04'],
    ['negative (above the appraisal)', '-5.00'],
  ])('shows no discount badge when it is %s', (_name, discountPercent) => {
    renderPanel({ discountPercent });

    expect(screen.queryByText(/de desconto/)).not.toBeInTheDocument();
  });

  it('keeps the amount exactly as the API string, never through a JS number (AR-17)', () => {
    renderPanel({ currentMinimumPrice: '12345678901234567.89' });

    expect(screen.getByText('R$ 12.345.678.901.234.567,89')).toBeVisible();
  });

  it('says "Não informado" for a price Caixa did not publish, never R$ 0,00', () => {
    renderPanel({ currentMinimumPrice: null, appraisalPrice: null });

    expect(screen.getAllByText('Não informado')).toHaveLength(2);
    expect(screen.queryByText(/R\$ 0,00/)).not.toBeInTheDocument();
  });

  it('states the official-channels notice (RNF-27) with a Caixa link that opens safely in a new tab', () => {
    renderPanel();

    expect(
      screen.getByText(
        'O Farol dos Leilões não faz lances nem pagamentos. Lances e pagamentos são feitos só nos canais oficiais da Caixa.',
      ),
    ).toBeVisible();
    const link = screen.getByRole('link', {
      name: 'Ver este imóvel no site da Caixa (abre em nova aba)',
    });
    expect(link).toHaveAttribute(
      'href',
      'https://venda-imoveis.caixa.gov.br/imovel?hdnimovel=1444400000001',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');
  });

  it("keeps the notice but drops the link when the address is not on Caixa's site", () => {
    renderPanel({ detailsUrl: 'https://evil.example/x' });

    expect(screen.getByText(/canais oficiais da Caixa/)).toBeVisible();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('keeps the notice but drops the link when Caixa has no usable address', () => {
    renderPanel({ detailsUrl: 'javascript:alert(1)' });

    expect(screen.getByText(/canais oficiais da Caixa/)).toBeVisible();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('stamps the last successful daily update in Brasília time (BR-005-17, AC-16)', () => {
    renderPanel();

    expect(screen.getByText(/Dados atualizados em/)).toHaveTextContent(
      'Dados atualizados em 01/12/2026 07:42 (horário de Brasília)',
    );
  });

  it("never stamps the property's own date as the daily update when the last update is unknown (BR-005-17)", () => {
    renderPanel({ updatedAt: '2026-11-15T10:00:00.000Z' }, 'light', null);

    expect(screen.queryByText(/Dados atualizados em/)).not.toBeInTheDocument();
    expect(screen.queryByText(/15\/11\/2026/)).not.toBeInTheDocument();
  });

  it('states the off-sale date and the daily update as two lines (BR-005-23, BR-005-17)', () => {
    renderPanel({ active: false });

    expect(screen.getByText(/Últimos dados coletados em/)).toHaveTextContent(
      'Últimos dados coletados em 03/11/2026 07:42 (horário de Brasília)',
    );
    expect(screen.getByText(/Dados atualizados em/)).toHaveTextContent(
      'Dados atualizados em 01/12/2026 07:42 (horário de Brasília)',
    );
  });

  it('keeps only the off-sale line for a property off sale when the last update is unknown', () => {
    renderPanel({ active: false }, 'light', null);

    expect(screen.getByText(/Últimos dados coletados em/)).toBeVisible();
    expect(screen.queryByText(/Dados atualizados em/)).not.toBeInTheDocument();
  });
});
