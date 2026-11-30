'use client';

import ErrorOutlineOutlined from '@mui/icons-material/ErrorOutlineOutlined';
import Box from '@mui/material/Box';
import TextField, { type TextFieldProps } from '@mui/material/TextField';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { formatCount } from '@/lib/numbers';

export type CountedTextFieldProps = Omit<TextFieldProps, 'helperText' | 'error' | 'value'> & {
  value: string;
  /** Characters the value counts as, when the caller measures it (trimmed); default its length. */
  count?: number;
  max: number;
  help?: ReactNode;
  /** The field error; it takes the help's place, with an icon (DS-10), and is announced. */
  errorText?: string | null;
};

/**
 * DS-17 (SPEC-009 frames, "CharacterCount"): a text field with a live "12 de 200" under it. It
 * never cuts what is typed (a paste over the limit stays visible and is named by the error): the
 * caller validates. The counter turns red and bold past `max`, and is described to the field with
 * the help or the error, without being announced on every key.
 */
export default function CountedTextField({
  value,
  count = value.length,
  max,
  help,
  errorText,
  slotProps,
  fullWidth = true,
  ...rest
}: CountedTextFieldProps) {
  const t = useTranslations('patterns.countedTextField');
  const over = count > max;

  return (
    <TextField
      {...rest}
      value={value}
      fullWidth={fullWidth}
      error={Boolean(errorText)}
      helperText={
        <Box component="span" sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5 }}>
          <Box component="span" sx={{ minWidth: 0 }}>
            {errorText ? (
              <Box component="span" role="alert" sx={{ display: 'flex', gap: 0.5 }}>
                <ErrorOutlineOutlined aria-hidden fontSize="small" />
                <span>{errorText}</span>
              </Box>
            ) : (
              help
            )}
          </Box>
          <Box
            component="span"
            sx={(theme) => ({
              flexShrink: 0,
              whiteSpace: 'nowrap',
              fontVariantNumeric: 'tabular-nums',
              color: over ? 'error.main' : 'text.secondary',
              ...(over ? { fontWeight: theme.typography.fontWeightBold } : {}),
            })}
          >
            {t('counter', { count: formatCount(count), max: formatCount(max) })}
          </Box>
        </Box>
      }
      slotProps={{ ...slotProps, formHelperText: { sx: { mx: 0 } } }}
    />
  );
}
