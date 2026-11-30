'use client';

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';

export interface KeyFact {
  /** Stable key and, with `label`, the pair's identity. */
  id: string;
  /** What the fact is, from the catalogue: "Próxima cobrança". */
  label: string;
  /** The value: text, or `Money` / `DateText` (DS-29). */
  value: ReactNode;
}

export interface KeyFactsGridProps {
  facts: readonly KeyFact[];
  /**
   * `fit` (default): as many columns as there is room for. `ruled` (SPEC-009 frames): a record read
   * line by line, one column on a phone and `columns` from `sm`, each pair above a hairline.
   */
  variant?: 'fit' | 'ruled';
  /** Columns of `ruled` from `sm`; 2 by default. */
  columns?: 1 | 2;
}

/**
 * DS-17 (promoted from the auctions feature, SPEC-012 frame set 3): label/value facts about one
 * record in a responsive `<dl>`. As many columns as fit (192 px each, so one on a 360 px phone),
 * the label above the value (caption over a 600-weight body line). Domain-free (DS-03): the value is
 * whatever the caller renders.
 */
export default function KeyFactsGrid({ facts, variant = 'fit', columns = 2 }: KeyFactsGridProps) {
  const ruled = variant === 'ruled';
  return (
    <Box
      component="dl"
      sx={(theme) => ({
        display: 'grid',
        gridTemplateColumns: ruled
          ? 'minmax(0, 1fr)'
          : `repeat(auto-fit, minmax(${theme.spacing(24)}, 1fr))`,
        ...(ruled && columns === 2
          ? {
              [theme.breakpoints.up('sm')]: {
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              },
            }
          : {}),
        gap: theme.spacing(2, 3),
        m: 0,
      })}
    >
      {facts.map((fact) => (
        <Box
          key={fact.id}
          sx={{
            minWidth: 0,
            ...(ruled ? { borderBottom: 1, borderColor: 'divider', pb: 1 } : {}),
          }}
        >
          <Typography component="dt" variant="caption" sx={{ color: 'text.secondary' }}>
            {fact.label}
          </Typography>
          <Typography
            component="dd"
            variant="subtitle1"
            sx={{ m: 0, fontWeight: 600, overflowWrap: 'anywhere' }}
          >
            {fact.value}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}
