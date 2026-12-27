'use client';

import BlockOutlined from '@mui/icons-material/BlockOutlined';
import ErrorOutlineOutlined from '@mui/icons-material/ErrorOutlineOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import InboxOutlined from '@mui/icons-material/InboxOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import NotificationsOffOutlined from '@mui/icons-material/NotificationsOffOutlined';
import Box from '@mui/material/Box';
import Checkbox from '@mui/material/Checkbox';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormHelperText from '@mui/material/FormHelperText';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import ConfirmDialog from '@/app/components/patterns/ConfirmDialog';
import CountedTextField from '@/app/components/patterns/CountedTextField';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { apiJson } from '@/lib/api-client';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { singleLine } from '@/lib/forms/support-request-form';
import { reportClientError } from '@/lib/report-client-error';
import { ACCOUNTS_API, hasLiveSubscription, REASON_LENGTH } from './accounts-api';

const CONSEQUENCES = [
  { key: 'signIn', icon: LockOutlined },
  { key: 'erased', icon: InboxOutlined },
  { key: 'notices', icon: NotificationsOffOutlined },
  { key: 'history', icon: HistoryOutlined },
  { key: 'irreversible', icon: BlockOutlined },
] as const;

/**
 * BR-009-22: the answers that say the server refused and closed nothing. Closing cannot be undone,
 * so this lists what is known: any other failure (no answer, a 5xx, a body that cannot be read, a
 * code not listed) leaves the outcome unknown, and the dialog does not say that nothing changed.
 */
const REFUSALS = new Set([
  'ACCOUNT_STATE_CONFLICT',
  'ACCOUNT_EMAIL_MISMATCH',
  'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER',
  'VALIDATION_FAILED',
  'BAD_REQUEST',
  'PAYLOAD_TOO_LARGE',
  'TOO_MANY_REQUESTS',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'EMAIL_VERIFICATION_REQUIRED',
  'TERMS_ACCEPTANCE_REQUIRED',
  'CANNOT_DEACTIVATE_OWN_ACCOUNT',
  'NOT_FOUND',
]);

const isRefusal = (error: unknown): error is ApiError =>
  error instanceof ApiError && error.status < 500 && REFUSALS.has(error.code);

/** BR-009-22: the same comparison the server makes: no letter case, no spaces around it. */
const sameEmail = (typed: string, email: string | null) =>
  email !== null && typed.trim().toLowerCase() === email.trim().toLowerCase();

/**
 * DS-10, DS-21: a field error is an icon and words, not red alone, and it is announced: the press
 * that raised it left focus on the button (as `CountedTextField` does with its own).
 */
function FieldError({ children }: { children: ReactNode }) {
  return (
    <Box component="span" role="alert" sx={{ display: 'flex', gap: 0.5 }}>
      <ErrorOutlineOutlined aria-hidden fontSize="small" />
      <span>{children}</span>
    </Box>
  );
}

/**
 * What reading the record again after a failed request found: the account is closed, it is not, or
 * the record could not be read.
 */
export type Reread = 'closed' | 'read' | 'unread';

export interface CloseAccountDialogProps {
  account: {
    id: string;
    name: string;
    email: string | null;
    plan: { status: string } | null;
  };
  onClose: () => void;
  onDone: () => void;
  /**
   * The API refused or failed: the record is read again, so the screen shows what is true. On
   * `closed` the page closes this dialog, as after a success. `outcomeUnknown` is true when the
   * account may have been closed all the same.
   */
  onFailed: (outcomeUnknown: boolean) => Promise<Reread>;
}

/**
 * SPEC-009 BR-009-22 (DS-27, frame "Encerrar e apagar conta desativada", #201): an admin closes a
 * deactivated account when its holder asked. Three things are required: how the person asked (3 to
 * 500 characters, kept in the history until the account is erased), a tick that the request came
 * from the registered e-mail, and the account's e-mail typed in full (the server checks it again).
 * It says what changes and that nothing can be undone. A subscription that has not lapsed is warned
 * about, not blocked: closing does not cancel it (#320). SC-15: the text asks for no one else's data
 * and nothing typed here is logged or reported.
 */
export default function CloseAccountDialog({
  account,
  onClose,
  onDone,
  onFailed,
}: CloseAccountDialogProps) {
  const t = useTranslations('adminAccounts.close');
  const apiErrorMessage = useApiErrorMessage();
  const ackErrorId = useId();
  const [text, setText] = useState('');
  const [ticked, setTicked] = useState(false);
  const [typed, setTyped] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ title: string; text: string } | null>(null);
  const failureBox = useRef<HTMLDivElement>(null);
  // the outcome was once shown as not known, and no read since a refusal has said otherwise
  const doubt = useRef(false);

  // the admin is at the bottom of a long dialog when the answer arrives: show them the failure
  useEffect(() => {
    if (failure) failureBox.current?.scrollIntoView?.({ block: 'nearest' });
  }, [failure]);

  const line = singleLine(text);
  const reasonInvalid = line.length < REASON_LENGTH.min || line.length > REASON_LENGTH.max;
  const emailInvalid = !sameEmail(typed, account.email);
  const showReasonError = attempted && reasonInvalid;
  const showAckError = attempted && !ticked;
  const showEmailError = attempted && emailInvalid;

  const confirm = async () => {
    if (busy) return;
    setAttempted(true);
    if (reasonInvalid || !ticked || emailInvalid) return;
    setBusy(true);
    setFailure(null);
    try {
      await apiJson(ACCOUNTS_API.close(account.id), {
        method: 'POST',
        json: { reason: line, confirmEmail: typed.trim() },
      });
      onDone();
    } catch (error: unknown) {
      if (!(error instanceof ApiError)) reportClientError(error, { where: 'account close' });
      // busy until the record is read: an account that turns out closed shows no error at all
      const refused = isRefusal(error) ? error : null;
      const reread = await onFailed(!refused);
      if (reread === 'closed') return;
      if (refused && reread === 'read') doubt.current = false;
      // the conflict text says the screen was updated; unread, the account may even be closed
      const conflict = refused?.code === 'ACCOUNT_STATE_CONFLICT';
      if (!refused || (reread === 'unread' && (conflict || doubt.current))) {
        doubt.current = true;
        // the title too: it must not say the closure failed
        setFailure({ title: t('unknownTitle'), text: t('unknownOutcome') });
      } else {
        const text = conflict ? t('conflict') : apiErrorMessage(refused);
        setFailure({ title: t('failedTitle'), text });
      }
      setBusy(false);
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
          {t('lead')}
          {who}
        </>
      }
      consequences={CONSEQUENCES.map(({ key, icon }) => ({
        icon,
        text: t(`consequences.${key}`),
      }))}
      controls={
        <Stack spacing={2}>
          {hasLiveSubscription(account.plan) ? (
            <InlineAlert severity="warning" title={t('subscription.title')}>
              {t('subscription.text')}
            </InlineAlert>
          ) : null}
          {/* The frame puts the failure here, above the fields: so it is not `ConfirmDialog`'s own
              `error` slot, which is under them */}
          {failure ? (
            <Box ref={failureBox}>
              <InlineAlert severity="error" role="alert" title={failure.title}>
                {failure.text}
              </InlineAlert>
            </Box>
          ) : null}
          <CountedTextField
            label={t('field')}
            value={text}
            count={line.length}
            max={REASON_LENGTH.max}
            help={t('help')}
            placeholder={t('placeholder')}
            errorText={showReasonError ? t('invalid') : null}
            disabled={busy}
            multiline
            minRows={3}
            maxRows={8}
            onChange={(event) => setText(event.target.value)}
          />
          <FormControl error={showAckError} disabled={busy}>
            <FormControlLabel
              // DS-16: the whole row is the target
              sx={(theme) => ({ mx: 0, minHeight: theme.spacing(5.5), alignItems: 'center' })}
              control={
                <Checkbox
                  checked={ticked}
                  sx={showAckError ? { color: 'error.main' } : undefined}
                  onChange={(event) => setTicked(event.target.checked)}
                  slotProps={{
                    input: { 'aria-describedby': showAckError ? ackErrorId : undefined },
                  }}
                />
              }
              label={t('acknowledge')}
            />
            {showAckError ? (
              // under the label's text: the box and its padding take 42px
              <FormHelperText id={ackErrorId} sx={(theme) => ({ ml: theme.spacing(5.25) })}>
                <FieldError>{t('acknowledgeInvalid')}</FieldError>
              </FormHelperText>
            ) : null}
          </FormControl>
          <TextField
            label={t('emailField')}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            disabled={busy}
            error={showEmailError}
            helperText={
              showEmailError ? <FieldError>{t('emailInvalid')}</FieldError> : t('emailHelp')
            }
            type="email"
            autoComplete="off"
            fullWidth
          />
        </Stack>
      }
      confirmLabel={t('confirm')}
      busy={busy}
      busyLabel={t('busy')}
      onConfirm={() => void confirm()}
      onClose={onClose}
    />
  );
}
