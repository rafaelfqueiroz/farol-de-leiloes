import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import MultiSelectField from './MultiSelectField';

const CITIES = ['Natal', 'Parnamirim', 'Extremoz', 'Macaíba'] as const;

function Host({
  initial = [],
  onChange = vi.fn(),
  disabled,
  helperText,
}: {
  initial?: string[];
  onChange?: (next: string[]) => void;
  disabled?: boolean;
  helperText?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <MultiSelectField
      label="Cidades"
      options={CITIES}
      value={value}
      disabled={disabled}
      helperText={helperText}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('MultiSelectField', () => {
  it.each(['light', 'dark'] as const)(
    'passes axe closed, open and disabled with its help (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      const { container } = renderWithProviders(
        <>
          <Host initial={['Natal']} />
          <MultiSelectField
            label="Bairros"
            options={[]}
            value={[]}
            onChange={vi.fn()}
            disabled
            helperText="Escolha ao menos uma cidade."
          />
        </>,
        { scheme },
      );
      expect(await axe(container)).toHaveNoViolations();

      await user.click(screen.getByRole('combobox', { name: 'Cidades' }));
      expect(screen.getByRole('listbox')).toBeInTheDocument();
      expect(await axe(screen.getByRole('listbox'))).toHaveNoViolations();

      expect(screen.getByRole('combobox', { name: 'Bairros' })).toBeDisabled();
      expect(screen.getByRole('combobox', { name: 'Bairros' })).toHaveAccessibleDescription(
        'Escolha ao menos uma cidade.',
      );
    },
  );

  it.each([
    [[], ''],
    [['Natal'], 'Natal'],
    [['Natal', 'Parnamirim'], 'Natal, Parnamirim'],
    [['Natal', 'Parnamirim', 'Extremoz'], '3 selecionados'],
    [['Natal', 'Parnamirim', 'Extremoz', 'Macaíba'], '4 selecionados'],
  ])('summarises %j as %j in the field, with no chips', (value, summary) => {
    renderWithProviders(<Host initial={value} />);

    expect(screen.getByRole('combobox', { name: 'Cidades' })).toHaveValue(summary);
    expect(document.querySelector('.MuiChip-root')).toBeNull();
  });

  it('picks by keyboard, unpicks, keeping the list open and marking what is picked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(<Host onChange={onChange} />);

    await user.tab();
    expect(screen.getByRole('combobox', { name: 'Cidades' })).toHaveFocus();
    await user.keyboard('{ArrowDown}'); // opens the list
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['Natal']);
    // the highlight starts over after a pick
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['Natal', 'Parnamirim']);

    const list = screen.getByRole('listbox');
    expect(within(list).getByRole('option', { name: 'Natal' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(list).getByRole('option', { name: 'Extremoz' })).toHaveAttribute(
      'aria-selected',
      'false',
    );

    await user.click(within(list).getByRole('option', { name: 'Natal' }));
    expect(onChange).toHaveBeenLastCalledWith(['Parnamirim']);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('searches the options by typing and shows the summary as the placeholder meanwhile', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Host initial={['Natal', 'Parnamirim', 'Extremoz']} />);
    const field = screen.getByRole('combobox', { name: 'Cidades' });

    await user.click(field);
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('placeholder', '3 selecionados');
    await user.type(field, 'mac');

    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Macaíba']);

    await user.keyboard('{ArrowDown}{Enter}');
    await user.tab();
    expect(field).toHaveValue('4 selecionados');
  });

  it.each(['sao', 'SÃO', 'São'])(
    'finds "São Paulo" typing %j, ignoring accents and case',
    async (typed) => {
      const user = userEvent.setup();
      renderWithProviders(
        <MultiSelectField
          label="Cidades"
          options={['São Paulo', 'Santos']}
          value={[]}
          onChange={vi.fn()}
        />,
      );

      await user.type(screen.getByRole('combobox', { name: 'Cidades' }), typed);

      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['São Paulo']);
    },
  );

  it('says so when nothing matches', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Host />);

    await user.type(screen.getByRole('combobox', { name: 'Cidades' }), 'zzz');

    expect(screen.getByText('Nenhuma opção encontrada')).toBeInTheDocument();
  });
});
