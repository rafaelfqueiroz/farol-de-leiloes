'use client';

import ChevronLeftOutlined from '@mui/icons-material/ChevronLeftOutlined';
import ChevronRightOutlined from '@mui/icons-material/ChevronRightOutlined';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';

export interface PagerProps {
  /** 1-based. */
  page: number;
  pageCount: number;
  /** The range shown, already worded by the caller: "1–20 de 23 contas". */
  summary: string;
  onChange: (page: number) => void;
  disabled?: boolean;
}

/**
 * DS-17 (SPEC-009 frames): moves through a paged list one page at a time, with the range summary
 * the Pagination primitive asks for. Two 44 px buttons and "Página 1 de 3", so it fits 360 px.
 */
export default function Pager({ page, pageCount, summary, onChange, disabled }: PagerProps) {
  const t = useTranslations('patterns.pager');
  const button = { border: 1, borderColor: 'border.control', borderRadius: 1 } as const;

  return (
    <Box
      component="nav"
      aria-label={t('label')}
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1,
      }}
    >
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        {summary}
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <IconButton
          aria-label={t('previous')}
          disabled={disabled || page <= 1}
          onClick={() => onChange(page - 1)}
          sx={button}
        >
          <ChevronLeftOutlined />
        </IconButton>
        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {t('page', { page, pages: pageCount })}
        </Typography>
        <IconButton
          aria-label={t('next')}
          disabled={disabled || page >= pageCount}
          onClick={() => onChange(page + 1)}
          sx={button}
        >
          <ChevronRightOutlined />
        </IconButton>
      </Box>
    </Box>
  );
}
