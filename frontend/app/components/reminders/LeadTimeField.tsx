'use client';

import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import FormControl from '@mui/material/FormControl';
import FormLabel from '@mui/material/FormLabel';
import TextField from '@mui/material/TextField';
import { useTranslations } from 'next-intl';
import type { Ref } from 'react';
import { LEAD_SHORTCUTS, MINUTES_PER_UNIT, type LeadUnit } from '@/lib/reminder-schedule';

export interface LeadTimeFieldProps {
  /** What is typed in the number field. */
  amount: string;
  unit: LeadUnit;
  onChange: (amount: string, unit: LeadUnit) => void;
  /** The lead time the number and the unit make, in minutes; null when they make none. */
  minutes: number | null;
  /** Why the lead time cannot be used; shown under the number, announced as an alert. */
  error: string | null;
  disabled?: boolean;
  /** The number's input, for the form to send the focus to. */
  amountRef?: Ref<HTMLInputElement>;
}

const UNITS = Object.keys(MINUTES_PER_UNIT) as LeadUnit[];

/**
 * SPEC-007 BR-007-15, DL-007-06 (owner decision P2-B, frame s1): the lead time as a number and a
 * unit, always visible, with shortcuts that fill both. A shortcut shows as pressed while the two
 * fields make exactly its time, so typing 7 days reads as "1 semana". Wording from the catalogue
 * (DS-20); each control is 44 px (DS-16).
 */
export default function LeadTimeField({
  amount,
  unit,
  onChange,
  minutes,
  error,
  disabled = false,
  amountRef,
}: LeadTimeFieldProps) {
  const t = useTranslations('reminders.dialog');
  return (
    <FormControl component="fieldset" fullWidth disabled={disabled} sx={{ gap: 1.5 }}>
      <FormLabel component="legend">{t('leadLegend')}</FormLabel>
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start' }}>
        <TextField
          label={t('amount')}
          inputRef={amountRef}
          value={amount}
          onChange={(event) => onChange(event.target.value, unit)}
          error={error !== null}
          helperText={error ?? t('amountHelp')}
          slotProps={{
            htmlInput: { inputMode: 'numeric', autoComplete: 'off' },
            formHelperText: error === null ? {} : { role: 'alert' },
          }}
          sx={{ flex: '1 1 0', minWidth: 0 }}
        />
        <TextField
          select
          label={t('unit')}
          value={unit}
          onChange={(event) => onChange(amount, event.target.value as LeadUnit)}
          slotProps={{ select: { native: true } }}
          sx={{ flex: '0 0 40%', minWidth: 0 }}
        >
          {UNITS.map((option) => (
            <option key={option} value={option}>
              {t(`units.${option}`)}
            </option>
          ))}
        </TextField>
      </Box>
      <Box
        role="group"
        aria-label={t('shortcuts')}
        sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}
      >
        {LEAD_SHORTCUTS.map((shortcut) => {
          const pressed = minutes === shortcut.amount * MINUTES_PER_UNIT[shortcut.unit];
          return (
            <Chip
              key={shortcut.key}
              label={t(`shortcut.${shortcut.key}`)}
              clickable
              disabled={disabled}
              aria-pressed={pressed}
              color={pressed ? 'primary' : 'default'}
              variant={pressed ? 'filled' : 'outlined'}
              onClick={() => onChange(String(shortcut.amount), shortcut.unit)}
              // DS-16: 44 px target
              sx={(theme) => ({ height: theme.spacing(5.5) })}
            />
          );
        })}
      </Box>
    </FormControl>
  );
}
