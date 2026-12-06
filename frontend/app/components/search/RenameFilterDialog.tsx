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
import { useSavedFilters, type SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { useApiErrorMessage } from '@/lib/api-error';

export interface RenameFilterDialogProps {
  /** The filter being renamed; the dialog is open while it is mounted. */
  filter: SavedFilter;
  onClose: () => void;
}

// The API keeps names short; the field says no more than it will take.
const MAX_NAME_LENGTH = 100;

/**
 * SPEC-007 BR-007-09, BR-007-11 (frames s10, s11): the name in the field, selected. An empty name is
 * refused here; a name the person already uses (case and the spaces at the ends do not tell names
 * apart) is refused by the API, and its catalogue words (AR-39) show under the field. The dialog
 * stays open for another try, and nothing but the name is sent.
 */
export default function RenameFilterDialog({ filter, onClose }: RenameFilterDialogProps) {
  const t = useTranslations('savedFilters.renameDialog');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const { renameFilter } = useSavedFilters();
  const titleId = useId();
  const [name, setName] = useState(filter.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const close = () => {
    if (!saving) onClose();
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
      const renamed = await renameFilter(filter._id, trimmed);
      // null: nobody is signed in any more, so there is nothing to rename
      if (renamed !== null) onClose();
    } catch (failure: unknown) {
      setError(apiErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={close} maxWidth="xs" fullWidth aria-labelledby={titleId}>
      <form onSubmit={(event) => void submit(event)} noValidate>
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
            // the current name is selected, so typing replaces it
            onFocus={(event) => event.target.select()}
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
            {t('submit')}
          </BusyButton>
        </DialogActions>
      </form>
    </Dialog>
  );
}
