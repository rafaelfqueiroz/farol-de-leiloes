'use client';

import BlockOutlined from '@mui/icons-material/BlockOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import MailOutlined from '@mui/icons-material/MailOutlined';
import ScheduleOutlined from '@mui/icons-material/ScheduleOutlined';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type ReactNode } from 'react';
import ConfirmDialog from '@/app/components/patterns/ConfirmDialog';
import DateText from '@/app/components/patterns/DateText';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import KeyFactsGrid from '@/app/components/patterns/KeyFactsGrid';
import PageHeader from '@/app/components/patterns/PageHeader';
import PageShell from '@/app/components/patterns/PageShell';
import PlainText from '@/app/components/patterns/PlainText';
import Toast from '@/app/components/patterns/Toast';
import { useApiResource } from '@/app/components/plans/use-api-resource';
import { DataAccessBadge, RequestStatusBadge } from '@/app/components/support/badges';
import { apiJson } from '@/lib/api-client';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { formatDateTime } from '@/lib/dates';
import { reportClientError } from '@/lib/report-client-error';
import { BackLink } from './AccountRecordPage';
import {
  ADMIN_SUPPORT_API,
  adminDetailSchema,
  openedGrantSchema,
  type AdminDetail,
} from './support-admin-api';

const GENERIC_FAILURES = new Set(['BACKEND_UNAVAILABLE', 'INTERNAL_ERROR', 'UNKNOWN']);

/** What opening access means, on the panel and in the confirmation. */
const ACCESS_FACTS = [
  { key: 'readOnly', icon: VisibilityOutlined },
  { key: 'limit', icon: ScheduleOutlined },
  { key: 'logged', icon: HistoryOutlined },
] as const;

/** Why the access cannot be opened now; null when it can. */
function blockedBecause(request: AdminDetail) {
  if (request.status === 'closed') return 'closed';
  if (request.dataAccess === 'not_given') return 'notGiven';
  if (request.dataAccess === 'withdrawn') return 'withdrawn';
  if (request.otherGrant) return 'other';
  return request.grant ? 'own' : null;
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={1.5}>
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
          }}
        >
          <Typography id={id} variant="h4" component="h2">
            {title}
          </Typography>
          {aside}
        </Box>
        {children}
      </Stack>
    </Card>
  );
}

/** BR-009-08, BR-009-12: what the requester permitted and who holds access, in words. */
function AccessState({ request }: { request: AdminDetail }) {
  const t = useTranslations('adminSupport.access');
  const at = (value: string) => {
    const At = () => <DateText value={value} withTime zoneMarker={false} />;
    return At;
  };

  if (request.status === 'closed') {
    const date = at(request.closedAt ?? '');
    return (
      <InlineAlert severity="info" icon={<LockOutlined />} title={t('closed.title')}>
        {request.closedByName
          ? t.rich('closed.textBy', { name: request.closedByName, date })
          : t.rich('closed.text', { date })}
      </InlineAlert>
    );
  }
  if (request.dataAccess === 'withdrawn') {
    return (
      <InlineAlert severity="info" icon={<LockOutlined />} title={t('withdrawn.title')}>
        {t.rich('withdrawn.text', { date: at(request.dataAccessWithdrawnAt ?? '') })}
      </InlineAlert>
    );
  }
  if (request.dataAccess === 'not_given') {
    return (
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {t('notGiven')}
      </Typography>
    );
  }
  if (request.grant) {
    return (
      <InlineAlert severity="success" title={t('own.title')}>
        {t.rich('own.text', { date: at(request.grant.expiresAt) })}
      </InlineAlert>
    );
  }
  if (request.otherGrant) {
    const { adminName, openedAt, expiresAt } = request.otherGrant;
    return (
      <InlineAlert
        severity="info"
        icon={<VisibilityOutlined />}
        title={t('other.title', { name: adminName ?? t('other.unknown') })}
      >
        {t.rich('other.text', { opened: at(openedAt), expires: at(expiresAt) })}
      </InlineAlert>
    );
  }
  return (
    <>
      <Typography variant="body2">{t('allowed')}</Typography>
      <List disablePadding>
        {ACCESS_FACTS.map(({ key, icon: Icon }) => (
          <ListItem key={key} disableGutters sx={{ alignItems: 'flex-start', py: 0.5 }}>
            <ListItemIcon sx={(theme) => ({ minWidth: theme.spacing(4), mt: 0.25 })}>
              <Icon aria-hidden fontSize="small" />
            </ListItemIcon>
            <ListItemText
              primary={t(`facts.${key}`)}
              slotProps={{ primary: { variant: 'body2' } }}
            />
          </ListItem>
        ))}
      </List>
    </>
  );
}

type Dialog = {
  name: 'open' | 'close';
  busy: boolean;
  failure: string | null;
} | null;

function Request({ request, reload }: { request: AdminDetail; reload: () => Promise<unknown> }) {
  const t = useTranslations('adminSupport');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const blocked = blockedBecause(request);
  const requester = request.requester.name ?? tCommon('notInformed');

  const act = async () => {
    if (!dialog || dialog.busy) return;
    const { name } = dialog;
    setDialog({ name, busy: true, failure: null });
    try {
      if (name === 'close') {
        await apiJson(ADMIN_SUPPORT_API.close(request.id), { method: 'POST' });
        setToast(null); // "Acesso aberto até …" is no longer true
      } else {
        const grant = openedGrantSchema.parse(
          await apiJson<unknown>(ADMIN_SUPPORT_API.grant(request.id), { method: 'POST' }),
        );
        setToast(t('open.done', { date: formatDateTime(grant.expiresAt) }));
      }
      await reload();
      setDialog(null);
      // the button that opened the dialog is disabled or gone now
      top.current?.focus();
    } catch (error: unknown) {
      if (!(error instanceof ApiError)) reportClientError(error, { where: 'admin support' });
      const code = error instanceof ApiError ? error.code : 'UNKNOWN';
      // the screen shows what is true now, whatever went wrong
      await reload();
      setDialog({
        name,
        busy: false,
        failure:
          name === 'open' && code === 'NOT_FOUND'
            ? t('open.refused')
            : GENERIC_FAILURES.has(code)
              ? t(`${name}.failedText`)
              : apiErrorMessage(error),
      });
    }
  };

  const summary = (
    <Box
      component="span"
      sx={{
        display: 'block',
        mt: 1,
        p: 1.5,
        borderRadius: 1,
        bgcolor: 'background.muted',
        color: 'text.primary',
        overflowWrap: 'anywhere',
      }}
    >
      <Box component="strong" sx={{ display: 'block' }}>
        {request.protocol}
      </Box>
      {t('dialogSummary', { subject: request.subject, name: requester })}
    </Box>
  );

  return (
    <>
      <Box ref={top} tabIndex={-1}>
        <PageHeader
          title={request.protocol}
          titleAdornment={<RequestStatusBadge status={request.status} />}
          summary={t.rich('request.openedAt', {
            date: () => <DateText value={request.createdAt} withTime />,
          })}
        />
      </Box>
      <Box
        sx={(theme) => ({
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr)',
          [theme.breakpoints.up('lg')]: {
            gridTemplateColumns: `minmax(0, 1fr) ${theme.spacing(50)}`,
          },
          gap: 3,
          alignItems: 'start',
        })}
      >
        <Section title={t('request.message')}>
          <Box>
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {t('request.subject')}
            </Typography>
            {/* BR-009-11: text a person typed, shown as text */}
            <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
              {request.subject}
            </Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {t('request.message')}
            </Typography>
            <PlainText text={request.message} />
          </Box>
          <Typography variant="caption" sx={{ color: 'text.secondary' }}>
            {t('request.plainNote')}
          </Typography>
        </Section>
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          <Section title={t('request.requester')}>
            <KeyFactsGrid
              variant="ruled"
              columns={1}
              facts={[
                { id: 'name', label: t('request.name'), value: requester },
                {
                  id: 'email',
                  label: t('request.email'),
                  value: request.requester.email ?? tCommon('notInformed'),
                },
              ]}
            />
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {t('request.replyNote')}
            </Typography>
          </Section>
          <Section
            title={t('access.title')}
            aside={<DataAccessBadge access={request.dataAccess} />}
          >
            <AccessState request={request} />
            <Button
              variant="contained"
              startIcon={<VisibilityOutlined />}
              disabled={blocked !== null}
              aria-describedby={blocked ? 'why-open' : undefined}
              onClick={() => setDialog({ name: 'open', busy: false, failure: null })}
            >
              {t('access.openButton')}
            </Button>
            {blocked ? (
              <Typography id="why-open" variant="caption" sx={{ color: 'text.secondary' }}>
                {t(`access.blocked.${blocked}`)}
              </Typography>
            ) : null}
          </Section>
          <Section title={t('end.title')}>
            {request.status === 'closed' ? (
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                {t('end.done')}
              </Typography>
            ) : (
              <>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                  {t('end.text')}
                </Typography>
                <Box>
                  <Button
                    variant="outlined"
                    color="destructive"
                    onClick={() => setDialog({ name: 'close', busy: false, failure: null })}
                  >
                    {t('end.button')}
                  </Button>
                </Box>
              </>
            )}
          </Section>
        </Stack>
      </Box>
      <ConfirmDialog
        open={dialog?.name === 'open'}
        destructive={false}
        title={t('open.title', { name: requester })}
        description={summary}
        consequences={ACCESS_FACTS.map(({ key, icon }) => ({
          icon,
          text: t(`open.consequences.${key}`),
        }))}
        confirmLabel={t('open.confirm')}
        busy={dialog?.busy ?? false}
        busyLabel={t('open.busy')}
        errorTitle={t('open.failedTitle')}
        error={dialog?.failure ?? null}
        onConfirm={() => void act()}
        onClose={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog?.name === 'close'}
        title={t('close.title', { protocol: request.protocol })}
        description={summary}
        consequences={[
          { icon: LockOutlined, text: t('close.consequences.access') },
          { icon: BlockOutlined, text: t('close.consequences.final') },
          { icon: MailOutlined, text: t('close.consequences.noMail') },
        ]}
        confirmLabel={t('close.confirm')}
        busy={dialog?.busy ?? false}
        busyLabel={t('close.busy')}
        errorTitle={t('close.failedTitle')}
        error={dialog?.failure ?? null}
        onConfirm={() => void act()}
        onClose={() => setDialog(null)}
      />
      <Toast message={toast} onClose={() => setToast(null)} />
    </>
  );
}

/**
 * SPEC-009 BR-009-08, BR-009-11, BR-009-12 (frames "Solicitação", approved on #9): one request for
 * the admin who answers it by email: the message as text, who sent it, the access to their data
 * (opened only when they permitted it) and closing it, which ends that access.
 */
export default function SupportRequestPage({ id }: { id: string }) {
  const t = useTranslations('adminSupport.request');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const { state, reload } = useApiResource<unknown>(ADMIN_SUPPORT_API.detail(id));
  const parsed = state.name === 'ready' ? adminDetailSchema.safeParse(state.data) : null;
  const request = parsed?.success ? parsed.data : null;
  const notFound =
    state.name === 'error' && state.error instanceof ApiError && state.error.code === 'NOT_FOUND';

  let content;
  if (request) {
    content = <Request request={request} reload={() => reload({ quiet: true })} />;
  } else if (state.name === 'error' || parsed?.success === false) {
    content = (
      <>
        <PageHeader title={t('pageTitle')} />
        <InlineAlert
          severity="error"
          role="alert"
          title={notFound ? t('notFound.title') : t('failed.title')}
          action={
            notFound ? (
              <Button variant="outlined" component={Link} href="/admin/support">
                {t('back')}
              </Button>
            ) : (
              <Button variant="outlined" onClick={() => void reload()}>
                {tCommon('retryAgain')}
              </Button>
            )
          }
        >
          {notFound
            ? t('notFound.text')
            : apiErrorMessage(state.name === 'error' ? state.error : null)}
        </InlineAlert>
      </>
    );
  } else {
    content = (
      <>
        <PageHeader title={t('pageTitle')} />
        <Stack spacing={3} role="status">
          <Box component="span" sx={visuallyHidden}>
            {t('loading')}
          </Box>
          {[240, 160].map((height) => (
            <Skeleton key={height} variant="rounded" height={height} aria-hidden />
          ))}
        </Stack>
      </>
    );
  }

  return (
    <PageShell width="app">
      <BackLink href="/admin/support" label={t('back')} />
      {content}
    </PageShell>
  );
}
