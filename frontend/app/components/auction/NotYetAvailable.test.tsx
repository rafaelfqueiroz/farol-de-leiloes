import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import NotYetAvailable from './NotYetAvailable';

describe('NotYetAvailable', () => {
  it.each(['light', 'dark'] as const)(
    'says "Ainda não disponível" and passes axe (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(<NotYetAvailable />, { scheme });

      expect(screen.getByText('Ainda não disponível')).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );
});
