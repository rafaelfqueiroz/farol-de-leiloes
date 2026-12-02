'use client';

import Box from '@mui/material/Box';
import FormHelperText from '@mui/material/FormHelperText';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import Decimal from 'decimal.js';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { formatMoneyInput, parseMoneyPtBr } from '@/lib/money';

export interface MoneyRange {
  /** Money strings of reais (AR-17): "150000.00". */
  min: string | null;
  max: string | null;
}

export interface MoneyRangeFieldProps {
  /** The group's name: "Lance mínimo atual". */
  legend: string;
  value: MoneyRange;
  /**
   * Called on blur or Enter (`commitOn` "blur") or on every change ("change"), and only with a
   * range that is valid: each side a money string or null (empty), and `min` not above `max`, and
   * never for the amounts `value` already holds. While the text is invalid the caller keeps the
   * last valid range and the fields show the error (after the field is left).
   */
  onChange: (next: MoneyRange) => void;
  /**
   * When a valid range leaves: "blur" (default; desktop, where every emit applies a search) or
   * "change" (a draft that is applied by a button, like the phone dialog of `FilterPanel`, which
   * hands it to its children: iOS Safari may not blur the input when a button is tapped).
   */
  commitOn?: 'blur' | 'change';
  disabled?: boolean;
}

type Side = 'min' | 'max';

/** The same amount (AR-17): "150000" equals "150000.00"; null equals only null. */
const sameAmount = (a: string | null, b: string | null) =>
  a === null || b === null ? a === b : new Decimal(a).eq(new Decimal(b));

const textOf = (value: string | null) => (value === null ? '' : formatMoneyInput(value));

/**
 * DS-17 (SPEC-005 frame, "Preço De/Até"): two fields with an "R$" prefix for a price range. The
 * text is pt-BR ("150.000,50") and leaves as a money string, never a JS number (AR-17). A side that
 * is not an amount, or a "De" above "Até", shows an error tied to the field with `aria-describedby`.
 */
export default function MoneyRangeField({
  legend,
  value,
  onChange,
  commitOn = 'blur',
  disabled,
}: MoneyRangeFieldProps) {
  const t = useTranslations('patterns.moneyRangeField');
  const rangeErrorId = useId();
  const [text, setText] = useState<Record<Side, string>>({
    min: textOf(value.min),
    max: textOf(value.max),
  });
  const [touched, setTouched] = useState<Record<Side, boolean>>({ min: false, max: false });
  const [seen, setSeen] = useState(value);

  // the caller changed the range (a chip removed, "Limpar filtros"): show it, unless the text
  // already means the same amount
  if (seen.min !== value.min || seen.max !== value.max) {
    setSeen(value);
    const keep = (side: Side) =>
      parseMoneyPtBr(text[side]) === value[side] ||
      (value[side] === null && text[side].trim() === '');
    setText({
      min: keep('min') ? text.min : textOf(value.min),
      max: keep('max') ? text.max : textOf(value.max),
    });
    setTouched({ min: false, max: false });
  }

  const readText = (typed: string) => (typed.trim() === '' ? null : parseMoneyPtBr(typed));
  const invalidText = (typed: string) => typed.trim() !== '' && parseMoneyPtBr(typed) === null;
  const isInverted = (min: string | null, max: string | null) =>
    min !== null && max !== null && new Decimal(min).gt(new Decimal(max));
  const inverted = isInverted(readText(text.min), readText(text.max));
  const showInvalid = (side: Side) => touched[side] && invalidText(text[side]);
  const showInverted = inverted && (touched.min || touched.max);

  // emits the range the given text means, when it is valid and not what `value` already holds
  const emit = (next: Record<Side, string>) => {
    if (invalidText(next.min) || invalidText(next.max)) return;
    const nextMin = readText(next.min);
    const nextMax = readText(next.max);
    if (isInverted(nextMin, nextMax)) return;
    if (sameAmount(nextMin, value.min) && sameAmount(nextMax, value.max)) return;
    onChange({ min: nextMin, max: nextMax });
  };

  const commit = (side: Side) => {
    setTouched((current) => ({ ...current, [side]: true }));
    emit(text);
  };

  const field = (side: Side, label: string) => {
    const errorId = `${rangeErrorId}-${side}`;
    const fieldError = showInvalid(side);
    const describedBy =
      [fieldError ? errorId : null, showInverted ? rangeErrorId : null].filter(Boolean).join(' ') ||
      undefined;
    return (
      <TextField
        label={label}
        value={text[side]}
        disabled={disabled}
        error={fieldError || showInverted}
        onChange={(event) => {
          const next = { ...text, [side]: event.target.value };
          setText(next);
          if (commitOn === 'change') emit(next);
        }}
        onBlur={() => commit(side)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit(side);
          }
        }}
        helperText={fieldError ? t('invalid') : undefined}
        slotProps={{
          input: {
            startAdornment: <InputAdornment position="start">{t('prefix')}</InputAdornment>,
          },
          htmlInput: { inputMode: 'decimal', autoComplete: 'off', 'aria-describedby': describedBy },
          formHelperText: { id: errorId },
        }}
        sx={{ minWidth: 0 }}
      />
    );
  };

  return (
    <Box component="fieldset" sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
      <Box component="legend" sx={(theme) => ({ ...theme.typography.subtitle2, p: 0, mb: 1 })}>
        {legend}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, alignItems: 'start' }}>
        {field('min', t('from'))}
        {field('max', t('to'))}
      </Box>
      {showInverted ? (
        <FormHelperText error id={rangeErrorId} role="alert" sx={{ mx: 0 }}>
          {t('range')}
        </FormHelperText>
      ) : null}
    </Box>
  );
}
