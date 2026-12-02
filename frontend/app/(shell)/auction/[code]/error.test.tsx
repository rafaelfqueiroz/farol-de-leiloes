import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import AuctionError from './error';

const report = vi.hoisted(() => vi.fn());
vi.mock('@/lib/report-client-error', () => ({ reportClientError: report }));

// DS-19: the error state of the property page; AR-39 the text is the catalogue's, never the exception's.
describe('AuctionError', () => {
  it('shows a retry in the catalogue wording, never the exception text, and reports it (SC-15)', async () => {
    const reset = vi.fn();
    const error = new Error('GET /auctions/:code answered 500');
    const { container } = renderWithProviders(<AuctionError error={error} reset={reset} />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Não foi possível carregar o imóvel' }),
    ).toBeVisible();
    expect(screen.queryByText(/answered 500/)).not.toBeInTheDocument();
    expect(report).toHaveBeenCalledWith(error, { where: 'auction/[code] page' });

    await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(await axe(container)).toHaveNoViolations();
  });
});
