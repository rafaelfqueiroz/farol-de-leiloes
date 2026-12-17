import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import BusyButton from './BusyButton';

// TS-19: the real theme in both schemes, the real catalogue, and an axe assertion.
describe('BusyButton', () => {
  it.each(['light', 'dark'] as const)(
    'is an ordinary button until busy, then aria-busy with its running label (%s)',
    async (scheme) => {
      const { container, rerender } = renderWithProviders(
        <BusyButton busyLabel="Abrindo pagamento…" variant="contained">
          Assinar
        </BusyButton>,
        { scheme },
      );
      const idle = screen.getByRole('button', { name: 'Assinar' });
      expect(idle).not.toHaveAttribute('aria-busy');
      expect(await axe(container)).toHaveNoViolations();

      rerender(
        <BusyButton busy busyLabel="Abrindo pagamento…" variant="contained">
          Assinar
        </BusyButton>,
      );

      const busy = screen.getByRole('button', { name: 'Abrindo pagamento…' });
      expect(busy).toHaveAttribute('aria-busy', 'true');
      expect(busy).toHaveAttribute('aria-disabled', 'true');
      expect(busy).not.toBeDisabled();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('ignores clicks while busy and keeps focus on the button', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = renderWithProviders(
      <BusyButton busyLabel="Mudando…" onClick={onClick}>
        Mudar
      </BusyButton>,
    );
    await user.click(screen.getByRole('button', { name: 'Mudar' }));
    expect(onClick).toHaveBeenCalledTimes(1);

    screen.getByRole('button', { name: 'Mudar' }).focus();
    rerender(
      <BusyButton busy busyLabel="Mudando…" onClick={onClick}>
        Mudar
      </BusyButton>,
    );
    await user.click(screen.getByRole('button', { name: 'Mudando…' }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Mudando…' })).toHaveFocus();
  });

  it('goes back to its label and stops reserving the width when the action ends', () => {
    const { rerender } = renderWithProviders(
      <BusyButton busy busyLabel="Mudando…">
        Mudar
      </BusyButton>,
    );
    rerender(<BusyButton busyLabel="Mudando…">Mudar</BusyButton>);

    const button = screen.getByRole('button', { name: 'Mudar' });
    expect(button).not.toHaveAttribute('aria-busy');
    expect(button).not.toHaveAttribute('aria-disabled');
  });

  it.each(['light', 'dark'] as const)(
    'while waiting it keeps focus, ignores clicks, submits nothing and lines up its digits (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
      const { container } = renderWithProviders(
        <form onSubmit={onSubmit}>
          <BusyButton type="submit" waiting busyLabel="Mudando…" onClick={onClick}>
            Reenviar em 1:42
          </BusyButton>
        </form>,
        { scheme },
      );
      const button = screen.getByRole('button', { name: 'Reenviar em 1:42' });

      await user.click(button);
      await user.keyboard('{Enter}');

      expect(button).toHaveFocus();
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).not.toHaveAttribute('aria-busy');
      expect(button).not.toBeDisabled();
      expect(button).toHaveStyle({ fontVariantNumeric: 'tabular-nums' });
      expect(onClick).not.toHaveBeenCalled();
      expect(onSubmit).not.toHaveBeenCalled();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('with `reserve`, keeps room for those labels and the busy one, and names only what it shows', () => {
    const reserve = ['Reenviar', 'Reenviar em 120:00'];
    const button = (state: { busy?: boolean; waiting?: boolean }, label: string) => (
      <BusyButton {...state} reserve={reserve} busyLabel="Enviando…">
        {label}
      </BusyButton>
    );
    const { rerender } = renderWithProviders(button({}, 'Reenviar'));
    const element = screen.getByRole('button');
    const room = () =>
      [...element.querySelectorAll('span[aria-hidden="true"]:not([role="progressbar"])')].map(
        (each) => each.textContent,
      );

    for (const [state, label, name] of [
      [{}, 'Reenviar', 'Reenviar'],
      [{ busy: true }, 'Reenviar', 'Enviando…'],
      [{ waiting: true }, 'Reenviar em 1:42', 'Reenviar em 1:42'],
    ] as const) {
      rerender(button(state, label));
      expect(element).toHaveAccessibleName(name);
      expect(room()).toEqual(['Reenviar', 'Reenviar em 120:00', 'Enviando…']);
    }
  });

  // tabular figures widen the hyphen of "e-mail" too: only a countdown and its room use them
  it('with `reserve`, spaces its own words as any button does until it waits', () => {
    const { rerender } = renderWithProviders(
      <BusyButton reserve={['Reenviar em 120:00']} busyLabel="Enviando…">
        Reenviar e-mail
      </BusyButton>,
    );
    const element = screen.getByRole('button', { name: 'Reenviar e-mail' });
    const room = screen.getByText('Reenviar em 120:00');

    expect(element).not.toHaveStyle({ fontVariantNumeric: 'tabular-nums' });
    expect(room).toHaveStyle({ fontVariantNumeric: 'tabular-nums' });
    rerender(
      <BusyButton waiting reserve={['Reenviar em 120:00']} busyLabel="Enviando…">
        Reenviar em 1:42
      </BusyButton>,
    );
    expect(element).toHaveStyle({ fontVariantNumeric: 'tabular-nums' });
  });

  it('can still be disabled outright', () => {
    renderWithProviders(
      <BusyButton disabled busyLabel="Mudando…">
        Mudar
      </BusyButton>,
    );

    expect(screen.getByRole('button', { name: 'Mudar' })).toBeDisabled();
  });
});
