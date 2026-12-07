import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { auctionRecord } from '@/test/auction-record';
import { renderWithProviders } from '@/test/render';
import AuctionPricePanel from './AuctionPricePanel';

// BR-005-17, BR-003-23, AR-24: the panel's round date and update stamp are Brasília time, whatever
// zone the device is in. Runs in the date-zone projects of vitest.config.ts.
describe('AuctionPricePanel dates', () => {
  it('reads Brasília time whatever the device zone is', () => {
    renderWithProviders(
      <AuctionPricePanel
        auction={auctionRecord({
          detailsCollectedAt: '2026-11-30T09:00:00.000Z',
          // 02:30 UTC on the 10th is 23:30 on the 9th in Brasília: a Tokyo or Los Angeles clock differs
          currentRound: { label: '1º Leilão', date: '2026-12-10T02:30:00.000Z' },
        })}
        lastCollectedAt="2026-12-01T10:42:00.000Z"
        lastUpdate="2026-12-01T10:42:00.000Z"
      />,
    );

    expect(screen.getByText('09/12/2026 23:30')).toBeVisible();
    expect(screen.getByText('01/12/2026 07:42')).toBeVisible();
    expect(screen.getAllByText(/\(horário de Brasília\)/)).toHaveLength(2);
  });
});
