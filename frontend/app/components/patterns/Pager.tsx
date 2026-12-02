'use client';

import ChevronLeftOutlined from '@mui/icons-material/ChevronLeftOutlined';
import ChevronRightOutlined from '@mui/icons-material/ChevronRightOutlined';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Pagination from '@mui/material/Pagination';
import TextField from '@mui/material/TextField';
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
  /** The page numbers instead of "Página 1 de 3": for a list wide enough to hold them. */
  numbered?: boolean;
  /** The page sizes to offer (SPEC-005: 20, 40, 60) with "Por página"; none, none shown. */
  pageSizes?: readonly number[];
  /** The size in use; one of `pageSizes`. */
  pageSize?: number;
  onPageSizeChange?: (pageSize: number) => void;
}

/**
 * DS-17 (SPEC-009 frames): moves through a paged list one page at a time, with the range summary
 * the Pagination primitive asks for. Two 44 px buttons and "Página 1 de 3", so it fits 360 px;
 * `numbered` (SPEC-004 frame) shows the Pagination primitive's page numbers, labelled in pt-BR.
 */
export default function Pager({
  page,
  pageCount,
  summary,
  onChange,
  disabled,
  numbered = false,
  pageSizes,
  pageSize,
  onPageSizeChange,
}: PagerProps) {
  const t = useTranslations('patterns.pager');
  const button = { border: 1, borderColor: 'border.control', borderRadius: 1 } as const;
  const range = (
    <Typography
      variant="caption"
      sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}
    >
      {summary}
    </Typography>
  );
  const frame = {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 1,
  } as const;

  const sizes =
    pageSizes && pageSizes.length > 0 && onPageSizeChange ? (
      <TextField
        select
        size="small"
        label={t('pageSize')}
        value={pageSize ?? pageSizes[0]}
        disabled={disabled}
        onChange={(event) => onPageSizeChange(Number(event.target.value))}
        slotProps={{ select: { native: true } }}
      >
        {pageSizes.map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </TextField>
    ) : null;

  if (numbered) {
    return (
      <Box sx={{ ...frame, px: 2, py: 1.5 }}>
        {range}
        <Pagination
          page={page}
          count={pageCount}
          disabled={disabled}
          color="primary"
          shape="rounded"
          aria-label={t('label')}
          onChange={(_event, next) => onChange(next)}
          getItemAriaLabel={(type, item, selected) => {
            if (type === 'previous') return t('previous');
            if (type === 'next') return t('next');
            const values = { page: item ?? page };
            return selected ? t('current', values) : t('goTo', values);
          }}
        />
        {sizes}
      </Box>
    );
  }

  return (
    <Box component="nav" aria-label={t('label')} sx={frame}>
      {range}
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
      {sizes}
    </Box>
  );
}
