import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

const withdrawn = {
  available: false,
  active: false,
  currentMinimumPrice: '150000.00',
  currentRound: { label: '2º Leilão', date: '2026-11-03T13:00:00.000Z' },
};

function renderWithdrawn(scheme: 'light' | 'dark' = 'light', onToggle = vi.fn()) {
  return renderWithProviders(
    <AuctionCard
      auction={auctionRecord(withdrawn)}
      isFavorite
      withdrawn
      onToggleFavorite={onToggle}
    />,
    { scheme },
  );
}

// SPEC-007 BR-007-05, DL-007-01 (frame "Lista de favoritos", the withdrawn card): a favourite whose
// property left the sale is grey, says so in words (DS-10), shows the LAST known price and date, and
// keeps the filled heart plus a written remove button.
describe('AuctionCard, withdrawn from sale', () => {
  it.each(['light', 'dark'] as const)(
    'says it is no longer available, with the last price and date, and passes axe (%s)',
    async (scheme) => {
      const { container } = renderWithdrawn(scheme);

      expect(screen.getByText('Não está mais disponível')).toBeVisible();
      expect(screen.getByText('Último lance mínimo')).toBeVisible();
      expect(screen.getByText('R$ 150.000,00')).toBeVisible();
      expect(screen.getByText(/Última data:/)).toBeVisible();
      expect(screen.getByText(/03\/11\/2026/)).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('drops the current-state wording and pills of an active card', () => {
    renderWithdrawn();

    expect(screen.queryByText('Lance mínimo atual')).not.toBeInTheDocument();
    expect(screen.queryByText(/de desconto/)).not.toBeInTheDocument();
    expect(screen.queryByText('Desocupado')).not.toBeInTheDocument();
    expect(screen.queryByText(/1º Leilão|2º Leilão ·/)).not.toBeInTheDocument();
  });

  it('keeps the heart filled and removes from the heart and from the written button', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    renderWithdrawn('light', onToggle);

    const heart = screen.getByRole('button', {
      name: /^Remover dos favoritos: Casa em Ponta Negra/,
    });
    expect(heart).toHaveAttribute('aria-pressed', 'true');
    await user.click(heart);
    await user.click(screen.getByRole('button', { name: 'Remover dos favoritos' }));

    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it('still opens the property', () => {
    renderWithdrawn();

    expect(screen.getByRole('link', { name: 'Casa em Ponta Negra' })).toHaveAttribute(
      'href',
      '/auction/1444400000001',
    );
  });

  it('says the date is unknown when the property has none', () => {
    renderWithProviders(
      <AuctionCard
        auction={auctionRecord({ ...withdrawn, currentRound: null, rounds: null })}
        isFavorite
        withdrawn
        onToggleFavorite={vi.fn()}
      />,
    );

    expect(screen.getByText('Última data não conhecida')).toBeVisible();
  });

  it('takes the date of the last round when no round is current', () => {
    renderWithProviders(
      <AuctionCard
        auction={auctionRecord({
          ...withdrawn,
          currentRound: null,
          rounds: [
            {
              label: '1º Leilão',
              minimumPrice: '200000.00',
              date: '2026-10-01T13:00:00.000Z',
              current: false,
              past: true,
            },
            {
              label: '2º Leilão',
              minimumPrice: '150000.00',
              date: '2026-11-03T13:00:00.000Z',
              current: false,
              past: true,
            },
          ],
        })}
        isFavorite
        withdrawn
        onToggleFavorite={vi.fn()}
      />,
    );

    expect(screen.getByText(/03\/11\/2026/)).toBeVisible();
  });

  it('shows no written remove button on an active card', () => {
    renderWithProviders(
      <AuctionCard auction={auctionRecord()} isFavorite onToggleFavorite={vi.fn()} />,
    );

    expect(screen.queryByRole('button', { name: 'Remover dos favoritos' })).not.toBeInTheDocument();
  });
});
