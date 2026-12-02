'use client';

import CloseOutlined from '@mui/icons-material/CloseOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import { useTranslations } from 'next-intl';

export interface AppliedFilter {
  /** Stable and unique: "city:Natal". */
  id: string;
  /** Already worded by the caller: "Cidade: Natal". */
  label: string;
  onRemove: () => void;
}

export interface AppliedFilterChipsProps {
  filters: readonly AppliedFilter[];
  onClear: () => void;
}

/**
 * DS-17 (SPEC-005 frame, "FilterChip"): one removable chip per applied filter and "Limpar
 * filtros". The chip is 36 px inside a 44 px target; its remove action is named "Remover filtro
 * Cidade: Natal" and Backspace or Delete on the focused chip removes it too. Nothing when no
 * filter is applied.
 */
export default function AppliedFilterChips({ filters, onClear }: AppliedFilterChipsProps) {
  const t = useTranslations('patterns.appliedFilterChips');
  if (filters.length === 0) return null;

  return (
    <Box
      role="group"
      aria-label={t('label')}
      sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}
    >
      {filters.map((filter) => (
        <Chip
          key={filter.id}
          label={filter.label}
          aria-label={t('remove', { filter: filter.label })}
          onClick={filter.onRemove}
          onDelete={filter.onRemove}
          deleteIcon={<CloseOutlined />}
          sx={(theme) => ({
            height: 36,
            position: 'relative',
            // the 44 px target around the 36 px chip (DS-16)
            '&::after': {
              content: '""',
              position: 'absolute',
              inset: `${theme.spacing(-0.5)} 0`,
            },
          })}
        />
      ))}
      <Button variant="text" onClick={onClear}>
        {t('clear')}
      </Button>
    </Box>
  );
}
