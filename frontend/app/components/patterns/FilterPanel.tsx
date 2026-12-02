'use client';

import CloseOutlined from '@mui/icons-material/CloseOutlined';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import Badge from '@mui/material/Badge';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import { useTheme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';

export interface FilterPanelMode {
  /** "blur" on the desktop column (every emit applies), "change" in the phone draft dialog. */
  commitOn: 'blur' | 'change';
}

export interface FilterPanelProps<T> {
  /** The applied filters. */
  value: T;
  /** What "Limpar filtros" sets. */
  emptyValue: T;
  /**
   * Desktop: every change of a filter. Phone: the draft, once, when the person confirms with "Ver
   * N imóveis"; closing the dialog drops it.
   */
  onChange: (next: T) => void;
  /** How many filters `value` applies (the opener says it; the header shows "Limpar filtros" for > 0). */
  appliedCount: number;
  /** What the draft would find, for "Ver N imóveis"; null while it is not known. */
  resultCount?: number | null;
  /** Phone only: the draft changed, so the caller can look up `resultCount` for it. */
  onDraftChange?: (draft: T) => void;
  /**
   * The filters, as a function of the value they edit, the setter to use for it and the commit
   * mode for their text fields: pass `commitOn` to a `MoneyRangeField` so that, in the phone
   * dialog, a typed price counts without leaving the field.
   */
  children: (value: T, setValue: (next: T) => void, mode: FilterPanelMode) => ReactNode;
  /** Top of the panel, above the filters: where "Filtros salvos" goes for a signed-in person. */
  top?: ReactNode;
}

/**
 * DS-17 (SPEC-005 frame, replaces the `FilterDrawer`): the search filters as a 296 px column from
 * `md` up, and below it a button "Filtros" that opens a full-screen dialog. The dialog edits a
 * local draft, with a sticky footer "Ver N imóveis" (applies) and "Limpar filtros"; the close
 * button and Esc drop the draft. MUI's dialog traps focus and gives it back to the opener.
 */
export default function FilterPanel<T>({
  value,
  emptyValue,
  onChange,
  appliedCount,
  resultCount = null,
  onDraftChange,
  children,
  top,
}: FilterPanelProps<T>) {
  const t = useTranslations('patterns.filterPanel');
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('md'));
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);

  if (wide) {
    return (
      <Paper
        component="aside"
        aria-labelledby={headingId}
        sx={{ width: 296, flexShrink: 0, p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Typography variant="h4" component="h2" id={headingId}>
            {t('title')}
          </Typography>
          {appliedCount > 0 ? (
            <Button variant="text" onClick={() => onChange(emptyValue)}>
              {t('clear')}
            </Button>
          ) : null}
        </Box>
        {top}
        {children(value, onChange, { commitOn: 'blur' })}
      </Paper>
    );
  }

  const updateDraft = (next: T) => {
    setDraft(next);
    onDraftChange?.(next);
  };
  const close = () => setOpen(false);

  return (
    <>
      <Button
        variant="outlined"
        aria-haspopup="dialog"
        aria-label={t('opener', { count: appliedCount })}
        startIcon={<TuneOutlined />}
        onClick={() => {
          setDraft(value);
          onDraftChange?.(value);
          setOpen(true);
        }}
      >
        <Badge
          badgeContent={appliedCount}
          color="primary"
          sx={{ '& .MuiBadge-badge': { position: 'static', transform: 'none', ml: 1 } }}
        >
          {t('title')}
        </Badge>
      </Button>
      <Dialog open={open} onClose={close} fullScreen aria-labelledby={headingId}>
        <DialogTitle
          id={headingId}
          component="div"
          sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Typography variant="h4" component="h2">
            {t('title')}
          </Typography>
          <IconButton aria-label={t('close')} onClick={close} edge="end">
            <CloseOutlined />
          </IconButton>
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {top}
          {children(draft, updateDraft, { commitOn: 'change' })}
        </DialogContent>
        <DialogActions
          sx={{
            flexDirection: 'column',
            alignItems: 'stretch',
            gap: 1,
            p: 2,
            borderTop: 1,
            borderColor: 'divider',
            '& > :not(style) ~ :not(style)': { ml: 0 },
          }}
        >
          <Button
            variant="contained"
            fullWidth
            onClick={() => {
              onChange(draft);
              close();
            }}
          >
            {resultCount === null ? t('applyUnknown') : t('apply', { count: resultCount })}
          </Button>
          <Button variant="text" fullWidth onClick={() => updateDraft(emptyValue)}>
            {t('clear')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
