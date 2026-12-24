'use client';

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import ConfirmDialog from '@/app/components/patterns/ConfirmDialog';

interface ReminderEmailsOffDialogProps {
  /** How many reminders are scheduled (at least one). */
  count: number;
  /** The save is under way: the dialog cannot be dismissed (frame F4d, state 2). */
  busy: boolean;
  /** Why it failed; nothing was changed (state 3). */
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * SPEC-008 BR-008-06 (frames F4a and F4d, owner-approved on issue #8): turning reminder e-mails off
 * cancels the scheduled reminders for good, so it asks first, with how many (DS-27).
 */
export default function ReminderEmailsOffDialog({
  count,
  busy,
  error,
  onConfirm,
  onClose,
}: ReminderEmailsOffDialogProps) {
  const t = useTranslations('notifications.preferences.remindersOff');
  return (
    <ConfirmDialog
      open
      // "e-mail" never breaks at its hyphen (frame F4a)
      title={t.rich('title', {
        nowrap: (chunks) => (
          <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
            {chunks}
          </Box>
        ),
      })}
      wrapActions
      description={
        <Typography variant="body2" component="span" sx={{ display: 'block' }}>
          {t('description', { count })}
        </Typography>
      }
      cancelLabel={t('keep')}
      confirmLabel={t('confirm')}
      busy={busy}
      busyLabel={t('confirming')}
      error={error}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <Typography variant="h6" component="p" sx={{ mt: 1.5 }}>
        {t('noRestore', { count })}
      </Typography>
    </ConfirmDialog>
  );
}
