'use client';

import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, type Ref } from 'react';
import DateText from '@/app/components/patterns/DateText';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import SavedFilterAlerts from './SavedFilterAlerts';
import { searchHrefFromFilterData } from './saved-filter-search';
import { useSavedFilterSummary } from './saved-filter-summary';

export interface SavedFilterRowProps {
  filter: SavedFilter;
  onRename: (filter: SavedFilter) => void;
  onDelete: (filter: SavedFilter) => void;
  /** The API answered a change of the alert switch (SPEC-008): the page says it was done. */
  onAlertsChanged: (filter: SavedFilter, enabled: boolean) => void;
  /**
   * The account turned the e-mail notice for new properties in saved filters off in its
   * preferences: a filter with alerts on then says no e-mail is sent (SPEC-008 frame choice 6A).
   */
  emailNoticeOff?: boolean;
  /** The name's heading, for the page to move focus to it when a neighbour row is deleted (DS-21). */
  headingRef?: Ref<HTMLHeadingElement>;
}

/**
 * SPEC-007 BR-007-10..12 (frame s9, the "SavedFilterRow"): the name, the values it asks for (worded
 * from `filters`, never from a stored text), the order and the day it was saved in Brasília time
 * (DS-26, DS-29), and "Ver imóveis", "Renomear", "Excluir". Each action is named for the filter, and
 * its visible words stay inside that name (WCAG 2.5.3). The actions are 44 px (DS-16) and wrap under
 * the text on a phone (DS-13). SPEC-008 BR-008-14 adds the alert switch under them (frame
 * "Filtros salvos", choice 4A), `SavedFilterAlerts`.
 */
export default function SavedFilterRow({
  filter,
  onRename,
  onDelete,
  onAlertsChanged,
  emailNoticeOff = false,
  headingRef,
}: SavedFilterRowProps) {
  const t = useTranslations('savedFilters');
  const { summary, sortLabel } = useSavedFilterSummary();
  const headingId = useId();
  const sort = sortLabel(filter.filters);
  const date = () => <DateText value={filter.createdAt} />;
  const caption =
    sort === null ? t.rich('savedOn', { date }) : t.rich('sortAndSavedOn', { sort, date });

  return (
    <Card component="article" aria-labelledby={headingId} sx={{ p: 2, minWidth: 0 }}>
      <Box
        sx={{
          display: 'flex',
          flexDirection: { xs: 'column', md: 'row' },
          alignItems: { md: 'center' },
          justifyContent: 'space-between',
          gap: 2,
          minWidth: 0,
        }}
      >
        <Box sx={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          <Typography
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            variant="h5"
            component="h2"
            sx={{ overflowWrap: 'anywhere' }}
          >
            {filter.name}
          </Typography>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {summary(filter.filters)}
          </Typography>
          <Typography variant="caption" sx={{ color: 'text.secondary' }}>
            {caption}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, flexShrink: 0 }}>
          <Button
            component={Link}
            href={searchHrefFromFilterData(filter.filters)}
            variant="contained"
            startIcon={<SearchOutlined />}
            aria-label={t('viewLabel', { name: filter.name })}
          >
            {t('view')}
          </Button>
          <Button
            variant="outlined"
            startIcon={<EditOutlined />}
            aria-label={t('renameLabel', { name: filter.name })}
            onClick={() => onRename(filter)}
          >
            {t('rename')}
          </Button>
          <Button
            variant="outlined"
            color="destructive"
            startIcon={<DeleteOutlined />}
            aria-label={t('deleteLabel', { name: filter.name })}
            onClick={() => onDelete(filter)}
          >
            {t('delete')}
          </Button>
        </Box>
      </Box>
      <SavedFilterAlerts
        filter={filter}
        emailNoticeOff={emailNoticeOff}
        onChanged={onAlertsChanged}
      />
    </Card>
  );
}
