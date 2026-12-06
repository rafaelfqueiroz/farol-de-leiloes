import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import Toast from './Toast';

// DS-17, DS-21 (WCAG 2.2.1 timing): a toast that offers an action ("Desfazer", SPEC-007 BR-007-03) stays long enough
// for keyboard and screen-reader users to reach it, and never while focus is in it.
describe('Toast with an action', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const action = (onClick = vi.fn()) => ({ label: 'Desfazer', onClick });

  it.each(['light', 'dark'] as const)(
    'announces politely, shows the action and a close button, and passes axe (%s)',
    async (scheme) => {
      const { baseElement } = renderWithProviders(
        <Toast message="Imóvel removido dos favoritos." onClose={vi.fn()} action={action()} />,
        { scheme },
      );

      const status = screen.getByRole('status');
      expect(status).toHaveTextContent('Imóvel removido dos favoritos.');
      expect(screen.getByRole('button', { name: 'Desfazer' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Fechar' })).toBeVisible();
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('runs the action and closes the toast', async () => {
    const onClose = vi.fn();
    const onClick = vi.fn();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProviders(<Toast message="Feito." onClose={onClose} action={action(onClick)} />);

    await user.click(screen.getByRole('button', { name: 'Desfazer' }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('is still there after the 6 s of a plain toast and goes after at least 10 s', () => {
    const onClose = vi.fn();
    renderWithProviders(<Toast message="Feito." onClose={onClose} action={action()} />);

    act(() => {
      vi.advanceTimersByTime(9_900);
    });
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not go away while focus is on the action', () => {
    const onClose = vi.fn();
    renderWithProviders(<Toast message="Feito." onClose={onClose} action={action()} />);

    fireEvent.focus(screen.getByRole('button', { name: 'Desfazer' }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the 6 s of a toast without an action', () => {
    const onClose = vi.fn();
    renderWithProviders(<Toast message="Feito." onClose={onClose} />);

    act(() => {
      vi.advanceTimersByTime(6_100);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Desfazer' })).not.toBeInTheDocument();
  });

  // the toast closes with an exit transition; its words and its action do not vanish before it ends
  it('keeps its message and action while it closes', () => {
    const action = { label: 'Desfazer', onClick: vi.fn() };
    const { rerender } = renderWithProviders(
      <Toast message="Feito." onClose={vi.fn()} action={action} />,
    );

    rerender(<Toast message={null} onClose={vi.fn()} />);

    expect(screen.getByRole('status')).toHaveTextContent('Feito.');
    expect(screen.getByRole('button', { name: 'Desfazer' })).toBeInTheDocument();
  });
});
