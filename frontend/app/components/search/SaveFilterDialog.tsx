'use client';

import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import BusyButton from '@/app/components/patterns/BusyButton';
import { useSavedFilters } from '@/app/contexts/SavedFiltersContext';
import { useApiErrorMessage } from '@/lib/api-error';
import type { SearchState } from '@/lib/search-query';
import { toFilterData } from './saved-filter-search';

export interface SaveFilterDialogProps {
  open: boolean;
  onClose: () => void;
  /** What is saved: every filter of this search and its sort. */
  search: SearchState;
  onSaved: () => void;
}

// The API keeps names short; the field says no more than it will take (MAX_NAME_LENGTH).
const MAX_NAME_LENGTH = 100;

/**
 * SPEC-005 "Salvar filtro" (signed in): names the current filters and sort and sends them all
 * (BR-007-10). The API's own refusals (name taken, limit reached, unconfirmed e-mail) are shown in
 * the field, in their catalogue words (AR-39); the dialog stays open for another try.
 */
export default function SaveFilterDialog({
  open,
  onClose,
  search,
  onSaved,
}: SaveFilterDialogProps) {
  const t = useTranslations('search.saved.dialog');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const { saveFilter } = useSavedFilters();
  const titleId = useId();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const close = () => {
    if (saving) return;
    setName('');
    setError(null);
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '') {
      setError(t('nameRequired'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveFilter(trimmed, toFilterData(search));
      setName('');
      onClose();
      onSaved();
    } catch (failure: unknown) {
      setError(apiErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={close} maxWidth="xs" fullWidth aria-labelledby={titleId}>
      <form onSubmit={submit} noValidate>
        <DialogTitle id={titleId} variant="h4" component="h2">
          {t('title')}
        </DialogTitle>
        <DialogContent>
          <TextField
            // eslint-disable-next-line jsx-a11y/no-autofocus -- focus moves to the name field when this modal dialog opens (DS-21)
            autoFocus
            margin="dense"
            fullWidth
            label={t('name')}
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={error !== null}
            helperText={error ?? t('help')}
            slotProps={{ htmlInput: { maxLength: MAX_NAME_LENGTH } }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button variant="text" onClick={close} disabled={saving}>
            {tCommon('cancel')}
          </Button>
          <BusyButton type="submit" variant="contained" busy={saving} busyLabel={t('saving')}>
            {tCommon('save')}
          </BusyButton>
        </DialogActions>
      </form>
    </Dialog>
  );
}
