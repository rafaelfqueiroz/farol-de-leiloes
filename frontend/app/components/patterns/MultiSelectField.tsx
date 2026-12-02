'use client';

import CheckBoxOutlineBlankOutlined from '@mui/icons-material/CheckBoxOutlineBlankOutlined';
import CheckBoxOutlined from '@mui/icons-material/CheckBoxOutlined';
import Autocomplete, { createFilterOptions } from '@mui/material/Autocomplete';
import TextField from '@mui/material/TextField';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';

export interface MultiSelectFieldProps {
  label: string;
  options: readonly string[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  /** Under the field: why it is disabled ("Escolha um estado primeiro."). */
  helperText?: string;
  loading?: boolean;
}

// "sao" finds "São Paulo": spelled out, not left to the library default
const filterOptions = createFilterOptions<string>({ ignoreAccents: true, ignoreCase: true });

/** The most names the field spells out; from the next one it counts them ("3 selecionados"). */
const MAX_NAMED = 2;

/**
 * DS-17 (SPEC-005 frame, "Autocomplete múltiplo com resumo"): an `Autocomplete` that lists its
 * choices with a check each and shows what is picked as a summary in the field ("Natal,
 * Parnamirim", "3 selecionados"), never as chips inside it: a picked value is removed from the
 * list or from the applied-filter chips. While the field has focus the summary moves to the
 * placeholder so typing can search the options (ignoring accents and case). The list is not
 * virtualised: fine up to about 1,000 options.
 */
export default function MultiSelectField({
  label,
  options,
  value,
  onChange,
  disabled,
  helperText,
  loading,
}: MultiSelectFieldProps) {
  const t = useTranslations('patterns.multiSelectField');
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);

  // a new array on every render would make the Autocomplete reset what is typed
  const picked = useMemo(() => [...value], [value]);
  const summary =
    value.length > MAX_NAMED ? t('summaryCount', { count: value.length }) : value.join(', ');

  return (
    <Autocomplete
      multiple
      disableCloseOnSelect
      disableClearable
      disabled={disabled}
      loading={loading}
      options={options}
      filterOptions={filterOptions}
      value={picked}
      onChange={(_event, next) => onChange(next)}
      inputValue={focused ? query : summary}
      onInputChange={(_event, next, reason) => setQuery(reason === 'input' ? next : '')}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        setQuery('');
      }}
      renderValue={() => null}
      noOptionsText={t('noOptions')}
      renderOption={(props, option, { selected }) => {
        const { key, ...rest } = props;
        const Icon = selected ? CheckBoxOutlined : CheckBoxOutlineBlankOutlined;
        return (
          <li key={key} {...rest} style={{ minHeight: 44 }}>
            <Icon aria-hidden fontSize="small" sx={{ mr: 1, color: 'primary.main' }} />
            {option}
          </li>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          helperText={helperText}
          placeholder={focused ? summary : undefined}
          slotProps={{
            input: params.InputProps,
            inputLabel: params.InputLabelProps,
            htmlInput: params.inputProps,
          }}
        />
      )}
    />
  );
}
