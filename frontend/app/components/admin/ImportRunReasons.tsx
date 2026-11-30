'use client';

import ErrorOutlineOutlined from '@mui/icons-material/ErrorOutlineOutlined';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import WarningAmberOutlined from '@mui/icons-material/WarningAmberOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import type { Theme } from '@mui/material/styles';
import type { SystemStyleObject } from '@mui/system';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { formatDate } from '@/lib/dates';
import type { RunReasons } from './import-run-view';

export interface ImportRunReasonsProps {
  /** The run's day, which names the button among the many alike. */
  brasiliaDate: string;
  reasons: RunReasons;
  /** `row` under a table row (one line until opened); `card` inside a card (two lines). */
  layout: 'row' | 'card';
}

/** SPEC-004 BR-004-27 (frame of /admin/imports): why a day failed, cut short until asked for. */
export default function ImportRunReasons({ brasiliaDate, reasons, layout }: ImportRunReasonsProps) {
  const t = useTranslations('adminImports.reasons');
  const text = useTranslations('adminImports.reasonText');
  const [open, setOpen] = useState(false);
  const id = useId();
  const card = layout === 'card';
  const Icon = reasons.severity === 'warning' ? WarningAmberOutlined : ErrorOutlineOutlined;
  const day = { date: formatDate(brasiliaDate) };

  // cut short until opened: two lines in a card, one under a table row
  const cut: SystemStyleObject<Theme> = card
    ? { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }
    : { whiteSpace: 'nowrap', textOverflow: 'ellipsis' };
  const shown: SystemStyleObject<Theme> = open
    ? { whiteSpace: 'normal' }
    : { ...(cut as object), overflow: 'hidden' };
  const placed: SystemStyleObject<Theme> = card ? { flexBasis: '100%', order: 1 } : { flex: 1 };

  const body = (
    <Box id={id} sx={[{ minWidth: 0 }, placed, shown]}>
      {open && reasons.keys.length > 1 ? (
        <Box component="ul" sx={{ m: 0, pl: 2.25, listStyle: 'disc' }}>
          {reasons.keys.map((key) => (
            <Typography component="li" variant="body2" key={key}>
              {text(key)}
            </Typography>
          ))}
        </Box>
      ) : (
        <Typography variant="body2" component="span">
          {reasons.keys.map((key) => text(key)).join(' ')}
        </Typography>
      )}
    </Box>
  );

  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: card ? 'wrap' : 'nowrap',
        alignItems: card ? 'center' : 'flex-start',
        columnGap: 1,
        minWidth: 0,
        ...(card ? { borderTop: 1, borderColor: 'divider', pt: 1 } : {}),
      }}
    >
      <Icon
        aria-hidden
        fontSize="small"
        sx={{
          flexShrink: 0,
          color: `${reasons.severity}.main`,
          ...(card ? {} : { mt: 0.25 }),
        }}
      />
      {card ? (
        <Typography variant="subtitle2" component="span" sx={{ flex: 1, minWidth: 0 }}>
          {t('title')}
        </Typography>
      ) : (
        <Box component="span" sx={visuallyHidden}>
          {t('title')}
        </Box>
      )}
      {card ? null : body}
      <Button
        variant="text"
        size={card ? 'medium' : 'small'}
        aria-expanded={open}
        aria-controls={id}
        aria-label={t(open ? 'hideLabel' : 'showLabel', day)}
        onClick={() => setOpen((value) => !value)}
        endIcon={
          <ExpandMoreOutlined
            aria-hidden
            sx={(theme) => ({
              transform: open ? 'rotate(180deg)' : 'none',
              transition: theme.transitions.create('transform'),
            })}
          />
        }
        sx={{
          flexShrink: 0,
          textDecoration: 'underline',
          '&:hover': { textDecoration: 'underline' },
          ...(card ? {} : { mt: -0.5 }),
        }}
      >
        {t(open ? 'hide' : 'show')}
      </Button>
      {card ? body : null}
    </Box>
  );
}
