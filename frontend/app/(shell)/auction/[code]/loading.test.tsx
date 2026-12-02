import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import AuctionLoading from './loading';

// DS-19: skeletons shaped like the page, named for assistive technology.
describe('AuctionLoading', () => {
  it('announces the loading as a named busy status and passes axe', async () => {
    const { container } = renderWithProviders(<AuctionLoading />);

    const status = screen.getByRole('status', { name: 'Carregando imóvel' });
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(await axe(container)).toHaveNoViolations();
  });
});
