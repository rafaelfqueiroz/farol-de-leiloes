'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import ConfirmDialog from '@/app/components/patterns/ConfirmDialog';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useSavedFilters, type SavedFilter } from '@/app/contexts/SavedFiltersContext';

export interface SavedFiltersPickerProps {
  /** The person chose a saved filter: the page turns it into a search. */
  onPick: (filter: SavedFilter) => void;
}

/**
 * SPEC-005 "Filtros salvos", at the top of the filter panel of a signed-in person. Choosing one
 * applies it; the chosen one can be deleted after a confirmation (the limit of saved filters is
 * lifted only that way). A visitor, and anyone while the list loads, sees nothing.
 */
export default function SavedFiltersPicker({ onPick }: SavedFiltersPickerProps) {
  const t = useTranslations('search.saved');
  const tLoadFailed = useTranslations('loadFailed.savedFilters');
  const tCommon = useTranslations('common');
  const { savedFilters, loading, loadFailed, isAuthenticated, deleteFilter, refreshFilters } =
    useSavedFilters();
  const [selectedId, setSelectedId] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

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
  if (savedFilters.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        {t('none')}
      </Typography>
    );
  }

  const selected = savedFilters.find((filter) => filter._id === selectedId) ?? null;

  const remove = async () => {
    if (selected === null) return;
    setBusy(true);
    setFailure(null);
    const done = await deleteFilter(selected._id);
    setBusy(false);
    if (done) {
      setConfirming(false);
      setSelectedId('');
    } else {
      setFailure(t('deleteFailed'));
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <TextField
        select
        label={t('label')}
        value={selected === null ? '' : selected._id}
        onChange={(event) => {
          setSelectedId(event.target.value);
          const picked = savedFilters.find((filter) => filter._id === event.target.value);
          if (picked) onPick(picked);
        }}
        slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
      >
        <option value="">{t('placeholder')}</option>
        {savedFilters.map((filter) => (
          <option key={filter._id} value={filter._id}>
            {filter.name}
          </option>
        ))}
      </TextField>
      {selected === null ? null : (
        <Button
          variant="text"
          color="error"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() => {
            setFailure(null);
            setConfirming(true);
          }}
        >
          {t('delete')}
        </Button>
      )}
      {selected === null ? null : (
        <ConfirmDialog
          open={confirming}
          title={t('deleteTitle', { name: selected.name })}
          description={t('deleteDescription')}
          confirmLabel={t('deleteConfirm')}
          busy={busy}
          busyLabel={t('deleting')}
          error={failure}
          onConfirm={() => void remove()}
          onClose={() => setConfirming(false)}
        />
      )}
    </Box>
  );
}
