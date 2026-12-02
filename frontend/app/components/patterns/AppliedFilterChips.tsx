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
 * filtros". The chip is 36 px; only its x removes the filter, a 44 px target that reaches past the
 * chip (a tap on the text does nothing). The chip is named "Remover filtro Cidade: Natal", and
 * Enter, Backspace or Delete on the focused chip removes it too. Nothing when no filter is
 * applied.
 */
export default function AppliedFilterChips({ filters, onClear }: AppliedFilterChipsProps) {
  const t = useTranslations('patterns.appliedFilterChips');
  if (filters.length === 0) return null;

  return (
    <Box
      role="group"
      aria-label={t('label')}
      // the rows' 44 px x targets reach 4 px past each chip: 12 px between rows keeps them apart
      sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 0.5, rowGap: 1.5 }}
    >
      {filters.map((filter) => (
        <Chip
          key={filter.id}
          label={filter.label}
          aria-label={t('remove', { filter: filter.label })}
          onDelete={filter.onRemove}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.target === event.currentTarget) {
              event.preventDefault();
              filter.onRemove();
            }
          }}
          deleteIcon={
            <CloseOutlined sx={{ boxSizing: 'content-box', width: 20, height: 20, p: 1.5 }} />
          }
          sx={{
            height: 36,
            // only the x removes (a tap on the text does nothing); it is a 44 px target (DS-16),
            // 20 px of icon and 12 px of padding, reaching 4 px past the chip
            '& .MuiChip-deleteIcon': { my: 0, mx: -1.5 },
          }}
        />
      ))}
      <Button variant="text" onClick={onClear}>
        {t('clear')}
      </Button>
    </Box>
  );
}
