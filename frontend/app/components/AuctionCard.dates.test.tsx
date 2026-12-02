import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { auctionRecord } from '@/test/auction-record';
import { renderWithProviders } from '@/test/render';
import AuctionCard from './AuctionCard';

// AR-24, BR-003-23: the round's date reads the same on any device. This file runs under the
// zones of the `dates:` projects (vitest.config.ts), among them America/Sao_Paulo, so a card
// that formatted in the browser's zone would fail in the other two.
describe('AuctionCard round date', () => {
  it('shows 10:00 of 9 December in Brasília for an instant at 13:00 UTC', () => {
    renderWithProviders(
      <AuctionCard
        auction={auctionRecord({
          currentRound: { label: '1º Leilão', date: '2026-12-09T13:00:00.000Z' },
        })}
        isFavorite={false}
        onToggleFavorite={() => undefined}
      />,
    );

    expect(screen.getByText(/09\/12\/2026/)).toBeVisible();
    expect(screen.getByText(/10:00/)).toBeVisible();
  });

  it('keeps the Brasília day for an instant that is the next day in UTC', () => {
    // 02:30 UTC on 10 December is 23:30 on the 9th in Brasília
    renderWithProviders(
      <AuctionCard
        auction={auctionRecord({
          currentRound: { label: '2º Leilão', date: '2026-12-10T02:30:00.000Z' },
        })}
        isFavorite={false}
        onToggleFavorite={() => undefined}
      />,
    );

    expect(screen.getByText(/09\/12\/2026/)).toBeVisible();
    expect(screen.getByText(/23:30/)).toBeVisible();
  });
});
