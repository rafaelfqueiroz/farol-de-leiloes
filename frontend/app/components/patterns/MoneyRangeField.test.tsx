import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import MoneyRangeField, { type MoneyRange } from './MoneyRangeField';

function Host({
  initial = { min: null, max: null },
  onChange,
}: {
  initial?: MoneyRange;
  onChange: (next: MoneyRange) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <MoneyRangeField
        legend="Lance mínimo atual"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
      <button type="button" onClick={() => setValue({ min: null, max: null })}>
        Zerar
      </button>
    </>
  );
}

describe('MoneyRangeField', () => {
  it.each(['light', 'dark'] as const)(
    'is a group named by its legend with "De" and "Até" and passes axe, also with errors (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      const { container } = renderWithProviders(<Host onChange={vi.fn()} />, { scheme });

      expect(screen.getByRole('group', { name: 'Lance mínimo atual' })).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      await user.type(screen.getByLabelText('De'), 'abc');
      await user.tab();
      await user.type(screen.getByLabelText('Até'), '10');
      await user.type(screen.getByLabelText('De'), '5');
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it.each([
    ['150.000', '150000.00'],
    ['150.000,50', '150000.50'],
    ['99', '99.00'],
  ])('reads %j as the money string %j on blur', async (typed, expected) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(<Host onChange={onChange} />);

    await user.type(screen.getByLabelText('De'), typed);
    expect(onChange).not.toHaveBeenCalled();
    await user.tab();

    expect(onChange).toHaveBeenCalledWith({ min: expected, max: null });
    // what was typed stays as typed
    expect(screen.getByLabelText('De')).toHaveValue(typed);
  });

  it('reads Enter like a blur and an emptied field as null', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(<Host initial={{ min: '100000.00', max: null }} onChange={onChange} />);

    expect(screen.getByLabelText('De')).toHaveValue('100.000');
    await user.clear(screen.getByLabelText('De'));
    await user.type(screen.getByLabelText('Até'), '200.000{Enter}');

    expect(onChange).toHaveBeenCalledWith({ min: null, max: '200000.00' });
  });

  it('refuses text that is not an amount, ties the error to the field and keeps the last range', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(<Host onChange={onChange} />);
    const from = screen.getByLabelText('De');

    await user.type(from, '150.5');
    expect(from).not.toBeInvalid(); // no error until the field is left
    await user.tab();

    expect(from).toBeInvalid();
    expect(from).toHaveAccessibleDescription(
      'Digite um valor em reais, como 150.000 ou 150.000,50.',
    );
    expect(onChange).not.toHaveBeenCalled();

    await user.clear(from);
    await user.type(from, '150.000');
    await user.tab();
    expect(from).not.toBeInvalid();
    expect(onChange).toHaveBeenCalledWith({ min: '150000.00', max: null });
  });

  it('says De is above Até on both fields, as an alert, and applies nothing', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(<Host onChange={onChange} />);

    await user.type(screen.getByLabelText('De'), '300.000');
    await user.tab();
    await user.type(screen.getByLabelText('Até'), '200.000');
    await user.tab();

    const message = 'O valor de “De” não pode ser maior que o de “Até”.';
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    for (const name of ['De', 'Até']) {
      expect(screen.getByLabelText(name)).toBeInvalid();
      expect(screen.getByLabelText(name)).toHaveAccessibleDescription(message);
    }
    expect(onChange).toHaveBeenCalledTimes(1); // only the valid "De" alone
    expect(onChange).toHaveBeenLastCalledWith({ min: '300000.00', max: null });

    // fixing it applies the range and clears the error
    await user.clear(screen.getByLabelText('Até'));
    await user.type(screen.getByLabelText('Até'), '400.000');
    await user.tab();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({ min: '300000.00', max: '400000.00' });
  });

  it('compares with decimals, so equal amounts and huge ones are in range', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(<Host onChange={onChange} />);

    await user.type(screen.getByLabelText('De'), '999.999.999.999.999,99');
    await user.type(screen.getByLabelText('Até'), '999.999.999.999.999,99');
    await user.tab();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({
      min: '999999999999999.99',
      max: '999999999999999.99',
    });
  });

  it('shows a range the caller sets from outside (a removed chip, "Limpar filtros")', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Host initial={{ min: '150000.50', max: '200000.00' }} onChange={vi.fn()} />,
    );
    expect(screen.getByLabelText('De')).toHaveValue('150.000,50');
    expect(screen.getByLabelText('Até')).toHaveValue('200.000');

    await user.click(screen.getByRole('button', { name: 'Zerar' }));

    expect(screen.getByLabelText('De')).toHaveValue('');
    expect(screen.getByLabelText('Até')).toHaveValue('');
  });

  it.each([
    ['150000', '150000.00'],
    ['150000.5', '150000.50'],
  ])('does not emit when a field is entered and left unchanged (%s vs %s)', async (incoming) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(<Host initial={{ min: incoming, max: null }} onChange={onChange} />);

    await user.click(screen.getByLabelText('De'));
    await user.tab();

    expect(onChange).not.toHaveBeenCalled();
  });

  it('in change mode emits a valid range on every change and nothing for invalid or inverted text', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(
      <MoneyRangeField
        legend="Lance mínimo atual"
        value={{ min: null, max: '100.00' }}
        onChange={onChange}
        commitOn="change"
      />,
    );

    await user.type(screen.getByLabelText('De'), '5');
    expect(onChange).toHaveBeenLastCalledWith({ min: '5.00', max: '100.00' });

    onChange.mockClear();
    fireEvent.change(screen.getByLabelText('De'), { target: { value: '500' } }); // above 100
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument(); // the error waits for the blur
    await user.tab();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('De'));
    onChange.mockClear();
    await user.type(screen.getByLabelText('De'), 'x');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('puts the "R$" prefix in each field', () => {
    renderWithProviders(<Host onChange={vi.fn()} />);

    expect(screen.getAllByText('R$')).toHaveLength(2);
  });
});
