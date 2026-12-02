import CheckCircleOutline from '@mui/icons-material/CheckCircleOutline';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import StatusRow from './StatusRow';

describe('StatusRow', () => {
  it.each(['light', 'dark'] as const)(
    'shows the label with its badge and passes axe (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(
        <div>
          <StatusRow
            label="FGTS"
            status="onTime"
            statusLabel="Aceita"
            icon={<CheckCircleOutline />}
          />
          <StatusRow label="Financiamento" status="cancelled" statusLabel="Não aceita" />
        </div>,
        { scheme },
      );

      expect(screen.getByText('FGTS')).toBeVisible();
      expect(screen.getByText('Aceita')).toBeVisible();
      expect(screen.getByText('Financiamento')).toBeVisible();
      expect(screen.getByText('Não aceita')).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('hides the icon from assistive technology (the badge carries the state in words)', () => {
    renderWithProviders(
      <StatusRow
        label="FGTS"
        status="onTime"
        statusLabel="Aceita"
        icon={<CheckCircleOutline data-testid="ic" />}
      />,
    );

    expect(screen.getByTestId('ic').closest('[aria-hidden="true"]')).not.toBeNull();
  });
});
