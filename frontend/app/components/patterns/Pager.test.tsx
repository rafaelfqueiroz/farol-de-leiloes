import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import Pager from './Pager';

const SIZES = [20, 40, 60] as const;

describe('Pager page size (SPEC-005)', () => {
  it.each(['light', 'dark'] as const)(
    'offers 20, 40 and 60 per page in both layouts and passes axe (%s)',
    async (scheme) => {
      const plain = renderWithProviders(
        <Pager
          page={1}
          pageCount={3}
          summary="1–20 de 50"
          onChange={vi.fn()}
          pageSizes={SIZES}
          pageSize={20}
          onPageSizeChange={vi.fn()}
        />,
        { scheme },
      );
      expect(screen.getByLabelText('Por página')).toHaveValue('20');
      expect(
        Array.from(screen.getByLabelText('Por página').querySelectorAll('option'), (o) => o.value),
      ).toEqual(['20', '40', '60']);
      expect(await axe(plain.container)).toHaveNoViolations();
      plain.unmount();

      const numbered = renderWithProviders(
        <Pager
          numbered
          page={1}
          pageCount={3}
          summary="1–20 de 50"
          onChange={vi.fn()}
          pageSizes={SIZES}
          pageSize={40}
          onPageSizeChange={vi.fn()}
        />,
        { scheme },
      );
      expect(screen.getByLabelText('Por página')).toHaveValue('40');
      expect(await axe(numbered.container)).toHaveNoViolations();
    },
  );

  it('reports the chosen size as a number, by keyboard', async () => {
    const user = userEvent.setup();
    const onPageSizeChange = vi.fn();
    renderWithProviders(
      <Pager
        page={1}
        pageCount={3}
        summary="1–20 de 50"
        onChange={vi.fn()}
        pageSizes={SIZES}
        pageSize={20}
        onPageSizeChange={onPageSizeChange}
      />,
    );

    await user.tab(); // previous (disabled on page 1) is skipped: next page
    await user.tab(); // "Por página"
    expect(screen.getByLabelText('Por página')).toHaveFocus();
    await user.selectOptions(screen.getByLabelText('Por página'), '60');

    expect(onPageSizeChange).toHaveBeenCalledWith(60);
  });

  it('shows no size field to a caller that does not pass the sizes', () => {
    const plain = renderWithProviders(
      <Pager page={1} pageCount={3} summary="1–20 de 50" onChange={vi.fn()} />,
    );
    expect(screen.queryByLabelText('Por página')).not.toBeInTheDocument();
    plain.unmount();

    renderWithProviders(
      <Pager numbered page={1} pageCount={3} summary="1–20 de 50" onChange={vi.fn()} />,
    );
    expect(screen.queryByLabelText('Por página')).not.toBeInTheDocument();
  });

  it('disables the size field with the rest of the pager', () => {
    renderWithProviders(
      <Pager
        disabled
        page={1}
        pageCount={3}
        summary="1–20 de 50"
        onChange={vi.fn()}
        pageSizes={SIZES}
        pageSize={20}
        onPageSizeChange={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Por página')).toBeDisabled();
  });
});
