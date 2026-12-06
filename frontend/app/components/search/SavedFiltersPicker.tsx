'use client';

import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import Popover from '@mui/material/Popover';
import MenuItem from '@mui/material/MenuItem';
import Typography from '@mui/material/Typography';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useSavedFilters, type SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { toApiQuery, type SearchState } from '@/lib/search-query';
import { searchFromFilterData } from './saved-filter-search';
import { useSavedFilterSummary } from './saved-filter-summary';

export interface SavedFiltersPickerProps {
  /** The search the panel shows now (the applied one, or the draft in the phone dialog). */
  value: SearchState;
  /** The person chose a saved filter: the page turns it into a search. */
  onPick: (filter: SavedFilter) => void;
}

/**
 * SPEC-005 "Filtros salvos" (SPEC-007 frames s6, s8), at the top of the filter panel of a signed-in
 * person: a button that opens a MUI `Menu` of two-line options (the name and what the filter asks
 * for) with "Gerenciar filtros" at its foot. Choosing one applies it and nothing more: renaming and
 * deleting are the /saved-filters page (BR-007-11, owner decision P3-B). It is a menu of radio
 * items, so a link can sit in the same list with valid semantics; Escape closes it and focus
 * returns to the button (DS-21), and every item is 44 px (DS-16). A visitor, and anyone while the
 * list loads, sees nothing; with none saved the open list says how to save the first (DS-19).
 */
export default function SavedFiltersPicker({ value, onPick }: SavedFiltersPickerProps) {
  const t = useTranslations('search.saved');
  const tLoadFailed = useTranslations('loadFailed.savedFilters');
  const tCommon = useTranslations('common');
  const { summary } = useSavedFilterSummary();
  const { savedFilters, loading, loadFailed, isAuthenticated, refreshFilters } = useSavedFilters();
  const [selectedId, setSelectedId] = useState('');
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const labelId = useId();
  const buttonId = useId();
  const menuId = useId();

  if (!isAuthenticated || loading) return null;
  if (loadFailed) {
    return (
      <InlineAlert
        severity="warning"
        title={tLoadFailed('title')}
        action={
          <Button variant="outlined" onClick={() => void refreshFilters()}>
            {tCommon('tryAgain')}
          </Button>
        }
      >
        {tLoadFailed('message')}
      </InlineAlert>
    );
  }

  // The filter counts as chosen only while the search is what it asks for (the same mapping that
  // applies it, from page 1). After the filters are changed by hand the button shows the
  // placeholder again, so picking the same filter once more applies it again.
  const asksFor = (filter: SavedFilter) =>
    toApiQuery({ ...searchFromFilterData(filter.filters, value), page: 1 }) ===
    toApiQuery({ ...value, page: 1 });
  const chosen = savedFilters.find((filter) => filter._id === selectedId) ?? null;
  const selected = chosen !== null && asksFor(chosen) ? chosen : null;
  const close = () => setAnchor(null);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <Typography id={labelId} variant="body2" component="span" sx={{ fontWeight: 500 }}>
        {t('label')}
      </Typography>
      <Button
        id={buttonId}
        variant="outlined"
        color="inherit"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-controls={anchor !== null ? menuId : undefined}
        aria-labelledby={`${labelId} ${buttonId}`}
        endIcon={<ExpandMoreOutlined />}
        onClick={(event) => setAnchor(event.currentTarget)}
        sx={(theme) => ({
          justifyContent: 'space-between',
          textAlign: 'left',
          borderColor: 'divider',
          color: selected === null ? 'text.secondary' : 'text.primary',
          fontWeight: 400,
          minHeight: theme.spacing(5.5),
        })}
      >
        <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {selected === null ? t('placeholder') : selected.name}
        </Box>
      </Button>
      {savedFilters.length === 0 ? (
        // s8: nothing to choose, so it is a note, not a menu with nothing in it
        <Popover
          id={menuId}
          anchorEl={anchor}
          open={anchor !== null}
          onClose={close}
          slotProps={{
            paper: { sx: { maxWidth: (theme) => `calc(100vw - ${theme.spacing(4)})` } },
          }}
        >
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1.5, maxWidth: 320 }}>
            {t('none')}
          </Typography>
        </Popover>
      ) : (
        <Menu
          id={menuId}
          anchorEl={anchor}
          open={anchor !== null}
          onClose={close}
          slotProps={{
            list: { 'aria-labelledby': labelId },
            paper: {
              sx: (theme) => ({
                width: anchor?.clientWidth,
                maxWidth: `calc(100vw - ${theme.spacing(4)})`,
              }),
            },
          }}
        >
          {savedFilters.map((filter) => (
            <MenuItem
              key={filter._id}
              role="menuitemradio"
              aria-checked={selected?._id === filter._id}
              selected={selected?._id === filter._id}
              onClick={() => {
                setSelectedId(filter._id);
                close();
                onPick(filter);
              }}
              sx={(theme) => ({ minHeight: theme.spacing(5.5), whiteSpace: 'normal' })}
            >
              <ListItemText
                primary={filter.name}
                secondary={summary(filter.filters)}
                slotProps={{
                  primary: { sx: { overflowWrap: 'anywhere' } },
                  secondary: { sx: { overflowWrap: 'anywhere' } },
                }}
              />
            </MenuItem>
          ))}
          {[
            <Divider key="divider" component="li" />,
            <MenuItem
              key="manage"
              component={Link}
              href="/saved-filters"
              onClick={close}
              sx={(theme) => ({ minHeight: theme.spacing(5.5) })}
            >
              <ListItemIcon>
                <TuneOutlined fontSize="small" />
              </ListItemIcon>
              {t('manage')}
            </MenuItem>,
          ]}
        </Menu>
      )}
    </Box>
  );
}
