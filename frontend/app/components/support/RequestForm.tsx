'use client';

import ErrorOutlineOutlined from '@mui/icons-material/ErrorOutlineOutlined';
import MailOutlined from '@mui/icons-material/MailOutlined';
import ScheduleOutlined from '@mui/icons-material/ScheduleOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import BusyButton from '@/app/components/patterns/BusyButton';
import CountedTextField from '@/app/components/patterns/CountedTextField';
import ExplainedCheckbox from '@/app/components/patterns/ExplainedCheckbox';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useAuth } from '@/app/contexts/AuthContext';
import { apiJson } from '@/lib/api-client';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import {
  MESSAGE_LENGTH,
  SUBJECT_LENGTH,
  supportRequestBody,
  supportRequestErrors,
  type SupportRequestFormValues,
} from '@/lib/forms/support-request-form';
import { reportClientError } from '@/lib/report-client-error';
import RequestSent, { type SentRequest } from './RequestSent';
import { createdRequestSchema, SUPPORT_API } from './support-api';

/** How long the button waits after "too many requests"; no countdown is shown (point 3 of #9). */
export const THROTTLE_PAUSE_MS = 60_000;

/** Codes whose own text says less than the frame's "nothing was lost, try again". */
const GENERIC_FAILURES = new Set(['BACKEND_UNAVAILABLE', 'INTERNAL_ERROR', 'UNKNOWN']);

const CONSENT_FACTS = ['readOnly', 'necessary', 'whileOpen', 'logged', 'withdraw'] as const;

const EMPTY: SupportRequestFormValues = { subject: '', message: '', allowDataAccess: false };

type Send = { name: 'idle' | 'sending' | 'throttled' } | { name: 'failed'; message: string };

function Heading() {
  const t = useTranslations('support.form');
  return (
    <Typography
      id="fm-h"
      variant="h4"
      component="h2"
      sx={(theme) => ({ scrollMarginTop: theme.spacing(10) })}
    >
      {t('heading')}
    </Typography>
  );
}

function Visitor({ email }: { email: string }) {
  const t = useTranslations('support.form.visitor');
  return (
    <>
      <Heading />
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {t('text')}
      </Typography>
      <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap' }}>
        <Button variant="contained" component={Link} href="/login?next=/support">
          {t('signIn')}
        </Button>
        <Button variant="outlined" component={Link} href="/register">
          {t('register')}
        </Button>
      </Stack>
      <Typography variant="caption" sx={{ color: 'text.secondary', overflowWrap: 'anywhere' }}>
        {t('noAccess', { email })}
      </Typography>
    </>
  );
}

/** BR-009-04: no fields until the address is confirmed; the link can be sent again from here. */
function Unconfirmed({ accountEmail, email }: { accountEmail: string; email: string }) {
  const t = useTranslations('support.form.unconfirmed');
  const apiErrorMessage = useApiErrorMessage();
  const { resendVerificationEmail, refreshUser } = useAuth();
  const [resend, setResend] = useState<Send | { name: 'sent' }>({ name: 'idle' });

  const sendLink = async () => {
    setResend({ name: 'sending' });
    try {
      await resendVerificationEmail();
      setResend({ name: 'sent' });
    } catch (error: unknown) {
      if (error instanceof ApiError && error.code === 'EMAIL_ALREADY_VERIFIED') {
        await refreshUser();
        return;
      }
      setResend({ name: 'failed', message: apiErrorMessage(error) });
    }
  };

  return (
    <>
      <Heading />
      <InlineAlert severity="warning" icon={<MailOutlined />} title={t('title')}>
        {t('text', { email: accountEmail })}
      </InlineAlert>
      {resend.name === 'sent' ? (
        <InlineAlert severity="success" role="status">
          {t('resent', { email: accountEmail })}
        </InlineAlert>
      ) : (
        <Box>
          <BusyButton
            variant="outlined"
            busy={resend.name === 'sending'}
            busyLabel={t('resending')}
            onClick={() => void sendLink()}
          >
            {t('resend')}
          </BusyButton>
        </Box>
      )}
      {resend.name === 'failed' ? (
        <InlineAlert severity="error" role="alert">
          {resend.message}
        </InlineAlert>
      ) : null}
      <Typography variant="caption" sx={{ color: 'text.secondary', overflowWrap: 'anywhere' }}>
        {t('hint', { email })}
      </Typography>
    </>
  );
}

function Fields({ onSent }: { onSent: (request: SentRequest) => void }) {
  const t = useTranslations('support.form');
  const apiErrorMessage = useApiErrorMessage();
  const { refreshUser } = useAuth();
  const [values, setValues] = useState<SupportRequestFormValues>(EMPTY);
  // errors show from the first attempt to send, then follow what is typed
  const [attempted, setAttempted] = useState(false);
  const [send, setSend] = useState<Send>({ name: 'idle' });
  const subjectField = useRef<HTMLInputElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);

  const found = supportRequestErrors(values);
  const errors = attempted ? found : {};
  const body = supportRequestBody(values);
  const sending = send.name === 'sending';

  useEffect(() => {
    if (send.name !== 'throttled') return;
    const timer = setTimeout(() => setSend({ name: 'idle' }), THROTTLE_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [send.name]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending || send.name === 'throttled') return;
    setAttempted(true);
    if (found.subject) return subjectField.current?.focus();
    if (found.message) return messageField.current?.focus();
    setSend({ name: 'sending' });
    try {
      const created = createdRequestSchema.parse(
        await apiJson<unknown>(SUPPORT_API.create, { method: 'POST', json: body }),
      );
      onSent({ ...body, ...created });
    } catch (error: unknown) {
      if (!(error instanceof ApiError)) reportClientError(error, { where: 'support form' });
      const code = error instanceof ApiError ? error.code : 'UNKNOWN';
      if (code === 'TOO_MANY_REQUESTS') return setSend({ name: 'throttled' });
      if (code === 'EMAIL_VERIFICATION_REQUIRED') await refreshUser();
      setSend({
        name: 'failed',
        message: GENERIC_FAILURES.has(code) ? t('sendFailed.text') : apiErrorMessage(error),
      });
    }
  };

  const messageError = errors.message
    ? errors.message.kind === 'short'
      ? t('errors.messageShort')
      : t('errors.messageLong', { count: errors.message.excess })
    : null;

  return (
    <>
      <Heading />
      {errors.subject || errors.message ? (
        <InlineAlert severity="error" role="alert">
          {t('errors.summary')}
        </InlineAlert>
      ) : null}
      {send.name === 'failed' ? (
        <InlineAlert
          severity="error"
          role="alert"
          icon={<ErrorOutlineOutlined />}
          title={t('sendFailed.title')}
        >
          {send.message}
        </InlineAlert>
      ) : null}
      {send.name === 'throttled' ? (
        <InlineAlert
          severity="warning"
          role="alert"
          icon={<ScheduleOutlined />}
          title={t('throttled.title')}
        >
          {t('throttled.text')}
        </InlineAlert>
      ) : null}
      <Stack component="form" spacing={2} noValidate onSubmit={(event) => void submit(event)}>
        <CountedTextField
          label={t('subject')}
          value={values.subject}
          count={body.subject.length}
          max={SUBJECT_LENGTH.max}
          help={t('subjectHelp')}
          errorText={errors.subject ? t('errors.subject') : null}
          disabled={sending}
          inputRef={subjectField}
          onChange={(event) => setValues({ ...values, subject: event.target.value })}
        />
        <CountedTextField
          label={t('message')}
          value={values.message}
          count={body.message.length}
          max={MESSAGE_LENGTH.max}
          help={t('messageHelp')}
          errorText={messageError}
          disabled={sending}
          inputRef={messageField}
          multiline
          minRows={5}
          maxRows={14}
          onChange={(event) => setValues({ ...values, message: event.target.value })}
        />
        <ExplainedCheckbox
          checked={values.allowDataAccess}
          disabled={sending}
          onChange={(allowDataAccess) => setValues({ ...values, allowDataAccess })}
          label={t('consent.label')}
          note={t('consent.note')}
          explanationTitle={t('consent.title')}
          explanation={CONSENT_FACTS.map((fact) => t(`consent.${fact}`))}
        />
        <Box>
          <BusyButton
            type="submit"
            variant="contained"
            busy={sending}
            busyLabel={t('submitting')}
            disabled={send.name === 'throttled'}
          >
            {send.name === 'throttled'
              ? t('wait')
              : send.name === 'failed'
                ? t('retry')
                : t('submit')}
          </BusyButton>
        </Box>
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {t('how')}
        </Typography>
      </Stack>
    </>
  );
}

export interface RequestFormProps {
  /** The support address, or the words that stand in for it while it is not known. */
  email: string;
  /** A request was stored: the requester's list reads again. */
  onSent: () => void;
}

/**
 * SPEC-009 BR-009-04..BR-009-08: the card of a new request. What it holds depends on who is here:
 * a visitor is asked to sign in, an unconfirmed account to confirm its address, a confirmed one
 * gets the form and then the protocol. The API decides again on every request (AR-51).
 */
export default function RequestForm({ email, onSent }: RequestFormProps) {
  const t = useTranslations('support.form');
  const tCommon = useTranslations('common');
  const { user, loading, sessionLookupFailed, loadUser } = useAuth();
  const [sent, setSent] = useState<SentRequest | null>(null);
  const [round, setRound] = useState(0);

  let content;
  if (loading) {
    content = (
      <>
        <Heading />
        <Stack spacing={1.5} role="status">
          <Box component="span" sx={visuallyHidden}>
            {t('checking')}
          </Box>
          {[20, 56, 140, 44].map((height) => (
            <Skeleton key={height} variant="rounded" height={height} aria-hidden />
          ))}
        </Stack>
      </>
    );
  } else if (!user && sessionLookupFailed) {
    content = (
      <>
        <Heading />
        <InlineAlert
          severity="error"
          role="alert"
          title={t('sessionError.title')}
          action={
            <Button variant="outlined" onClick={() => void loadUser()}>
              {tCommon('retryAgain')}
            </Button>
          }
        >
          {t('sessionError.text', { email })}
        </InlineAlert>
      </>
    );
  } else if (!user) {
    content = <Visitor email={email} />;
  } else if (user.emailVerified === false) {
    content = <Unconfirmed accountEmail={user.email} email={email} />;
  } else if (sent) {
    content = (
      <RequestSent
        request={sent}
        accountEmail={user.email}
        onAnother={() => {
          setSent(null);
          setRound((current) => current + 1);
        }}
      />
    );
  } else {
    content = (
      <Fields
        // a second request starts clean
        key={round}
        onSent={(request) => {
          setSent(request);
          onSent();
        }}
      />
    );
  }

  return (
    <Box
      component="section"
      aria-labelledby="fm-h"
      aria-busy={loading}
      sx={(theme) => ({
        bgcolor: 'background.paper',
        border: 1,
        borderColor: 'divider',
        borderRadius: `${theme.shape.panelRadius}px`,
        p: { xs: 2, sm: 3 },
      })}
    >
      <Stack spacing={2}>{content}</Stack>
    </Box>
  );
}
