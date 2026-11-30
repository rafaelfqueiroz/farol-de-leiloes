'use client';

import InboxOutlined from '@mui/icons-material/InboxOutlined';
import KeyOutlined from '@mui/icons-material/KeyOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import NotificationsOffOutlined from '@mui/icons-material/NotificationsOffOutlined';
import ScheduleOutlined from '@mui/icons-material/ScheduleOutlined';
import UndoOutlined from '@mui/icons-material/UndoOutlined';
import Box from '@mui/material/Box';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import ConfirmDialog from '@/app/components/patterns/ConfirmDialog';
import CountedTextField from '@/app/components/patterns/CountedTextField';
import { apiJson } from '@/lib/api-client';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { singleLine } from '@/lib/forms/support-request-form';
import { reportClientError } from '@/lib/report-client-error';
import { ACCOUNTS_API, NOTE_MAX, REASON_LENGTH } from './accounts-api';

export type StatusChange = 'deactivate' | 'reactivate';

const CONSEQUENCES = {
  deactivate: [
    { key: 'signIn', icon: LockOutlined },
    { key: 'notices', icon: NotificationsOffOutlined },
    { key: 'kept', icon: InboxOutlined },
    { key: 'reversible', icon: UndoOutlined },
  ],
  reactivate: [
    { key: 'signIn', icon: KeyOutlined },
    { key: 'reminders', icon: ScheduleOutlined },
  ],
} as const;

const GENERIC_FAILURES = new Set(['BACKEND_UNAVAILABLE', 'INTERNAL_ERROR', 'UNKNOWN']);

export interface StatusChangeDialogProps {
  change: StatusChange;
  account: { id: string; name: string; email: string | null };
  onClose: () => void;
  onDone: () => void;
  /** The API refused or failed: the record is read again, so the screen shows what is true. */
  onFailed: () => void;
}

/**
 * SPEC-009 BR-009-15, BR-009-17 (DS-27, frames "Desativar" and "Reativar"): the confirmation of a
 * status change, naming the account and saying what changes and what does not. A deactivation needs
 * a reason of 3 to 500 characters; a reactivation takes an optional note. Both are kept in the
 * account's history until the account is purged (BR-010-15). That purge does not reach a text about
 * ANOTHER account that names a person, so both fields ask for no one else's data (SC-15).
 */
export default function StatusChangeDialog({
  change,
  account,
  onClose,
  onDone,
  onFailed,
}: StatusChangeDialogProps) {
  const t = useTranslations(`adminAccounts.${change}`);
  const tDeactivate = useTranslations('adminAccounts.deactivate');
  const apiErrorMessage = useApiErrorMessage();
  const [text, setText] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const deactivating = change === 'deactivate';
  const line = singleLine(text);
  const max = deactivating ? REASON_LENGTH.max : NOTE_MAX;
  const invalid = line.length > max || (deactivating && line.length < REASON_LENGTH.min);

  const confirm = async () => {
    if (busy) return;
    setAttempted(true);
    if (invalid) return;
    setBusy(true);
    setFailure(null);
    try {
      await apiJson(ACCOUNTS_API[change](account.id), {
        method: 'POST',
        json: deactivating ? { reason: line } : line ? { note: line } : {},
      });
      onDone();
    } catch (error: unknown) {
      if (!(error instanceof ApiError)) reportClientError(error, { where: 'account status' });
      const code = error instanceof ApiError ? error.code : 'UNKNOWN';
      setFailure(GENERIC_FAILURES.has(code) ? t('failedText') : apiErrorMessage(error));
      setBusy(false);
      onFailed();
    }
  };

  const who = (
    <Box
      component="span"
      sx={{
        display: 'block',
        mt: 1.5,
        p: 1.5,
        borderRadius: 1,
        bgcolor: 'background.muted',
        color: 'text.primary',
        overflowWrap: 'anywhere',
      }}
    >
      <Box component="strong" sx={{ display: 'block' }}>
        {account.name}
      </Box>
      {account.email}
    </Box>
  );

  return (
    <ConfirmDialog
      open
      title={t('title', { name: account.name })}
      description={
        <>
          {deactivating ? tDeactivate('lead') : null}
          {who}
        </>
      }
      consequences={CONSEQUENCES[change].map(({ key, icon }) => ({
        icon,
        text: t(`consequences.${key}` as 'consequences.signIn'),
      }))}
      controls={
        <CountedTextField
          label={t('field')}
          value={text}
          count={line.length}
          max={max}
          help={t('help')}
          errorText={attempted && invalid ? t('invalid') : null}
          disabled={busy}
          multiline
          minRows={3}
          maxRows={8}
          onChange={(event) => setText(event.target.value)}
        />
      }
      confirmLabel={t('confirm')}
      busy={busy}
      busyLabel={t('busy')}
      destructive={deactivating}
      errorTitle={t('failedTitle')}
      error={failure}
      onConfirm={() => void confirm()}
      onClose={onClose}
    />
  );
}
