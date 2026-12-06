import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import MissingFavoriteCard from './MissingFavoriteCard';

// SPEC-007 BR-007-05, DL-007-01 (frame "Lista de favoritos", the card of a property that is no
// longer in the base): only the number is known; the one action is to remove it.
describe('MissingFavoriteCard', () => {
  it.each(['light', 'dark'] as const)(
    'names the property by its number, says only that is kept, and passes axe (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(
        <MissingFavoriteCard code="1444400012345" onRemove={vi.fn()} />,
        { scheme },
      );

      expect(
        screen.getByRole('heading', {
          level: 3,
          name: 'Imóvel 1444400012345 não está mais na base da Caixa',
        }),
      ).toBeVisible();
      expect(screen.getByText('Só guardamos o número do imóvel.')).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('removes from a button named for the property, whose label contains its visible text', async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    renderWithProviders(<MissingFavoriteCard code="1444400012345" onRemove={onRemove} />);

    const button = screen.getByRole('button', {
      name: 'Remover dos favoritos: imóvel 1444400012345',
    });
    expect(button).toHaveTextContent('Remover');
    await user.click(button);

    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
