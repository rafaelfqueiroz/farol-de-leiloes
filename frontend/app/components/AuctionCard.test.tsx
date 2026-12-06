import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AuctionRecord } from '@/lib/auction';
import { auctionRecord } from '@/test/auction-record';
import { axe, renderWithProviders } from '@/test/render';
import AuctionCard from './AuctionCard';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

function renderCard(
  overrides: Partial<AuctionRecord> = {},
  { scheme = 'light', isFavorite = false, onToggle = vi.fn() } = {},
) {
  return renderWithProviders(
    <AuctionCard
      auction={auctionRecord(overrides)}
      isFavorite={isFavorite}
      onToggleFavorite={onToggle}
    />,
    { scheme: scheme as 'light' | 'dark' },
  );
}

// TS-19. SPEC-005 BR-005-16, BR-005-22, BR-005-27 (frame "Resultado").
describe('AuctionCard', () => {
  it.each(['light', 'dark'] as const)(
    'shows a complete property and passes axe (%s)',
    async (scheme) => {
      const { container } = renderCard({ photoUrls: ['https://cdn.example/foto.jpg'] }, { scheme });

      expect(screen.getByRole('heading', { level: 3, name: 'Casa em Ponta Negra' })).toBeVisible();
      expect(screen.getByText('Natal/RN')).toBeVisible();
      expect(screen.getByText('Lance mínimo atual')).toBeVisible();
      expect(screen.getByText('R$ 187.500,00')).toBeVisible();
      expect(screen.getByText('R$ 250.000,00')).toBeVisible();
      expect(screen.getByText('25,0% de desconto')).toBeVisible();
      expect(screen.getByText('Desocupado')).toBeVisible();
      expect(screen.getByText('Leilão SFI')).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('never says "Preço mínimo" and keeps the money as the API string (AR-17)', () => {
    renderCard({ currentMinimumPrice: '187500.50' });

    expect(screen.queryByText(/preço mínimo/i)).not.toBeInTheDocument();
    expect(screen.getByText('R$ 187.500,50')).toBeVisible();
  });

  it('shows the discount cut to one place, never rounded up (BR-005-10)', () => {
    renderCard({ discountPercent: '39.96' });

    expect(screen.getByText('39,9% de desconto')).toBeVisible();
  });

  it('has no discount pill when the discount is unknown', () => {
    renderCard({ discountPercent: null });

    expect(screen.queryByText(/de desconto/)).not.toBeInTheDocument();
  });

  it.each([
    ['OCCUPIED', 'Ocupado'],
    ['UNOCCUPIED', 'Desocupado'],
    [null, 'Ocupação não informada'],
  ] as const)('shows occupancy %s as "%s"', (occupancy, label) => {
    renderCard({ occupancy });

    expect(screen.getByText(label)).toBeVisible();
    // an unknown occupancy is never read as one of the two answers
    if (occupancy === null) {
      expect(screen.queryByText('Ocupado')).not.toBeInTheDocument();
      expect(screen.queryByText('Desocupado')).not.toBeInTheDocument();
    }
  });

  it.each([
    ['SFI_AUCTION', 'Leilão SFI'],
    ['OPEN_BIDDING', 'Licitação Aberta'],
    ['DIRECT_ONLINE_SALES', 'Venda Direta Online'],
    ['ONLINE_SALES', 'Venda Online'],
  ] as const)('labels the modalidade %s with the catalogue wording (DS-28)', (modality, label) => {
    renderCard({ currentPhase: { modality } });

    expect(screen.getByText(label)).toBeVisible();
  });

  it('falls back to the last phase when the property has no current phase', () => {
    renderCard({
      currentPhase: null,
      phases: [{ modality: 'OPEN_BIDDING' }],
    });

    expect(screen.getByText('Licitação Aberta')).toBeVisible();
  });

  it('writes "Não informado" for an amount Caixa did not publish, never R$ 0,00', () => {
    renderCard({ currentMinimumPrice: null, appraisalPrice: null });

    expect(screen.getAllByText('Não informado')).toHaveLength(2);
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
  });

  it('shows the current round and its date in Brasília time, whatever the device zone', () => {
    // 13:00 UTC on 9 December is 10:00 in Brasília (and 22:00 in the test's Asia/Tokyo)
    renderCard({ currentRound: { label: '1º Leilão', date: '2026-12-09T13:00:00.000Z' } });

    expect(screen.getByText(/1º Leilão/)).toBeVisible();
    expect(screen.getByText(/09\/12\/2026/)).toBeVisible();
    expect(screen.getByText(/10:00/)).toBeVisible();
    expect(screen.getByText(/horário de Brasília/)).toBeVisible();
  });

  it.each([
    ['an open-ended round', { label: 'Venda Direta', date: null }],
    ['no round at all', null],
  ])('says "Venda direta, sem data" for a direct online sale with %s', (_name, currentRound) => {
    renderCard({
      currentRound,
      detailsCollectedAt: '2026-12-01T12:00:00.000Z',
      phases: [{ modality: 'DIRECT_ONLINE_SALES' }],
      currentPhase: { modality: 'DIRECT_ONLINE_SALES' },
    });

    expect(screen.getByText('Venda direta, sem data')).toBeVisible();
    expect(screen.queryByText('Data ainda não disponível')).not.toBeInTheDocument();
    expect(screen.queryByText(/horário de Brasília/)).not.toBeInTheDocument();
  });

  // BR-005-22: an unknown date is "not yet available", never a claim that the sale has no date
  it.each([
    ['an SFI auction with no current round', {}],
    [
      'an open bidding with an open-ended round',
      {
        currentRound: { label: 'Licitação', date: null },
        phases: [{ modality: 'OPEN_BIDDING' as const }],
        currentPhase: { modality: 'OPEN_BIDDING' as const },
      },
    ],
    ['details not yet collected', { detailsCollectedAt: null, currentPhase: null, phases: [] }],
    [
      'a direct online sale whose details are not collected yet',
      {
        detailsCollectedAt: null,
        currentPhase: { modality: 'DIRECT_ONLINE_SALES' as const },
        phases: [{ modality: 'DIRECT_ONLINE_SALES' as const }],
      },
    ],
  ])('says "Data ainda não disponível" for %s', (_name, overrides) => {
    renderCard({ currentRound: null, ...overrides });

    expect(screen.getByText('Data ainda não disponível')).toBeVisible();
    expect(screen.queryByText('Venda direta, sem data')).not.toBeInTheDocument();
  });

  it('shows the last known date, not the no-date label, for a property off sale (BR-005-23)', () => {
    renderWithProviders(
      <AuctionCard
        auction={auctionRecord({ active: false, currentRound: null })}
        isFavorite
        onToggleFavorite={vi.fn()}
        withdrawn
      />,
    );

    expect(screen.getByText('Última data não conhecida')).toBeVisible();
    expect(screen.queryByText('Venda direta, sem data')).not.toBeInTheDocument();
    expect(screen.queryByText('Data ainda não disponível')).not.toBeInTheDocument();
  });

  // AR-17: the percent is a decimal string; the badge follows the value as it would be shown
  it.each([
    ['-5.00', null],
    ['0.00', null],
    ['0.004', null],
    ['0.10', '0,1% de desconto'],
  ])('discount %s shows %s', (discountPercent, badge) => {
    renderCard({ discountPercent });

    if (badge === null) expect(screen.queryByText(/de desconto/)).not.toBeInTheDocument();
    else expect(screen.getByText(badge)).toBeVisible();
  });

  describe('photo', () => {
    it('shows the first photo of the property, named after it', () => {
      renderCard({ photoUrls: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'] });

      const photo = screen.getByRole('img', { name: 'Foto de Casa em Ponta Negra' });
      expect(photo).toHaveAttribute('src', 'https://cdn.example/a.jpg');
      expect(screen.queryByText('Foto ainda não disponível')).not.toBeInTheDocument();
    });

    it('uses the legacy image when there are no photos', () => {
      renderCard({ photoUrls: [], imageUrl: 'https://cdn.example/legacy.jpg' });

      expect(screen.getByRole('img', { name: /Foto de/ })).toHaveAttribute(
        'src',
        'https://cdn.example/legacy.jpg',
      );
    });

    it('shows the neutral placeholder when there is no photo at all', () => {
      renderCard({ photoUrls: [], imageUrl: null });

      expect(screen.getByText('Foto ainda não disponível')).toBeVisible();
      expect(screen.queryByRole('img', { name: /Foto de/ })).not.toBeInTheDocument();
    });

    it('falls back to the placeholder when the photo does not load', () => {
      renderCard({ photoUrls: ['https://cdn.example/broken.jpg'] });

      fireEvent.error(screen.getByRole('img', { name: /Foto de/ }));

      expect(screen.getByText('Foto ainda não disponível')).toBeVisible();
      expect(screen.queryByRole('img', { name: /Foto de/ })).not.toBeInTheDocument();
    });
  });

  describe('opening the property', () => {
    it('links the title to the property page and keeps the heart outside the link', () => {
      renderCard({ code: '1444400000099' });

      const link = screen.getByRole('link', { name: 'Casa em Ponta Negra' });
      expect(link).toHaveAttribute('href', '/auction/1444400000099');
      expect(within(link).queryByRole('button')).not.toBeInTheDocument();
      expect(screen.getAllByRole('link')).toHaveLength(1);
    });
  });

  describe('a code that is not numeric', () => {
    it('is encoded in the property page address', () => {
      renderCard({ code: 'A/1' });

      expect(screen.getByRole('link')).toHaveAttribute('href', '/auction/A%2F1');
    });
  });

  describe('favourite heart', () => {
    it('is a pressed-state button named after the property', () => {
      renderCard({}, { isFavorite: false });

      const heart = screen.getByRole('button', { name: 'Favoritar: Casa em Ponta Negra' });
      expect(heart).toHaveAttribute('aria-pressed', 'false');
    });

    it('says it is pressed and offers to remove when the property is a favourite', () => {
      renderCard({}, { isFavorite: true });

      const heart = screen.getByRole('button', {
        name: 'Remover dos favoritos: Casa em Ponta Negra',
      });
      expect(heart).toHaveAttribute('aria-pressed', 'true');
    });

    it('asks to toggle when pressed', async () => {
      const onToggle = vi.fn();
      renderCard({}, { onToggle });

      await userEvent.setup().click(screen.getByRole('button', { name: /^Favoritar/ }));

      expect(onToggle).toHaveBeenCalledTimes(1);
    });
  });
});
