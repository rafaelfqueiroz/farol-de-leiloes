'use client';

import CheckCircleOutlined from '@mui/icons-material/CheckCircleOutlined';
import InboxOutlined from '@mui/icons-material/InboxOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import ConfirmDialog from '@/app/components/patterns/ConfirmDialog';
import DataTable, { type DataColumn } from '@/app/components/patterns/DataTable';
import DateText from '@/app/components/patterns/DateText';
import EmptyState from '@/app/components/patterns/EmptyState';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import Pager from '@/app/components/patterns/Pager';
import Toast from '@/app/components/patterns/Toast';
import { useApiResource } from '@/app/components/plans/use-api-resource';
import { apiJson } from '@/lib/api-client';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { pageCount } from '@/lib/pagination';
import { reportClientError } from '@/lib/report-client-error';
import { DataAccessBadge, RequestStatusBadge } from './badges';
import { PAGE_SIZE, requestsPageSchema, SUPPORT_API, type RequestSummary } from './support-api';

/** BR-009-08: only a permission in force on an open request can be withdrawn. */
const canWithdraw = (row: RequestSummary) => row.status === 'open' && row.dataAccess === 'allowed';

type Withdrawal = {
  row: RequestSummary;
  busy: boolean;
  failure: { title: string; text: string } | null;
} | null;

/**
 * SPEC-009 BR-009-09, BR-009-08: the account's own requests (protocol, subject, date, status,
 * permission), and withdrawing the permission through a confirmation. A closed request keeps its
 * last permission value. The subject is rendered as text (BR-009-11).
 */
export default function MyRequests({ supportEmail }: { supportEmail: string }) {
  const t = useTranslations('support.requests');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const [page, setPage] = useState(1);
  const { state, reload } = useApiResource<unknown>(SUPPORT_API.mine(page));
  const [withdrawal, setWithdrawal] = useState<Withdrawal>(null);
  const [toast, setToast] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const parsed = state.name === 'ready' ? requestsPageSchema.safeParse(state.data) : null;
  const list = parsed?.success ? parsed.data : null;
  const failed = state.name === 'error' || parsed?.success === false;

  // arriving at #mine before the section existed (the list waits for the session)
  useEffect(() => {
    if (window.location.hash === '#mine') heading.current?.scrollIntoView?.();
  }, []);

  const withdraw = async () => {
    if (!withdrawal || withdrawal.busy) return;
    const { row } = withdrawal;
    setWithdrawal({ row, busy: true, failure: null });
    try {
      await apiJson(SUPPORT_API.withdraw(row.id), { method: 'POST' });
      await reload({ quiet: true });
      setWithdrawal(null);
      setToast(t('withdrawn'));
      // the button that opened the dialog is gone with the permission
      heading.current?.focus();
    } catch (error: unknown) {
      if (!(error instanceof ApiError)) reportClientError(error, { where: 'support withdraw' });
      const closed = error instanceof ApiError && error.code === 'SUPPORT_REQUEST_CLOSED';
      if (closed) await reload({ quiet: true });
      setWithdrawal({
        row,
        busy: false,
        failure: {
          title: t('dialog.failedTitle'),
          text: closed ? apiErrorMessage(error) : t('dialog.failedText', { email: supportEmail }),
        },
      });
    }
  };

  const withdrawButton = (row: RequestSummary, small: boolean) => (
    <Button
      variant="outlined"
      color="destructive"
      size={small ? 'small' : 'medium'}
      aria-label={t('withdrawLabel', { protocol: row.protocol })}
      onClick={() => setWithdrawal({ row, busy: false, failure: null })}
    >
      {t('withdraw')}
    </Button>
  );

  const columns: DataColumn<RequestSummary>[] = [
    { id: 'protocol', header: t('columns.protocol'), cell: (row) => row.protocol, width: 19 },
    { id: 'subject', header: t('columns.subject'), cell: (row) => row.subject },
    {
      id: 'createdAt',
      header: t('columns.createdAt'),
      cell: (row) => <DateText value={row.createdAt} />,
      width: 15,
    },
    {
      id: 'status',
      header: t('columns.status'),
      cell: (row) => <RequestStatusBadge status={row.status} />,
      width: 15,
    },
    {
      id: 'access',
      header: t('columns.access'),
      cell: (row) => <DataAccessBadge access={row.dataAccess} />,
      width: 19,
    },
    {
      id: 'action',
      header: t('columns.action'),
      cell: (row) =>
        canWithdraw(row) ? (
          withdrawButton(row, true)
        ) : (
          <>
            <span aria-hidden>{t('none')}</span>
            <Box component="span" sx={visuallyHidden}>
              {t('nothing')}
            </Box>
          </>
        ),
      width: 24,
    },
  ];

  const body = () => {
    if (failed) {
      return (
        <InlineAlert
          severity="error"
          role="alert"
          title={t('failed.title')}
          action={
            <Button variant="outlined" onClick={() => void reload()}>
              {tCommon('retryAgain')}
            </Button>
          }
        >
          {t('failed.text')}
        </InlineAlert>
      );
    }
    if (!list) {
      return (
        <Stack spacing={1} role="status">
          <Box component="span" sx={visuallyHidden}>
            {t('loading')}
          </Box>
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} variant="rounded" height={44} aria-hidden />
          ))}
        </Stack>
      );
    }
    if (list.total === 0) {
      return (
        <EmptyState
          icon={InboxOutlined}
          title={t('empty.title')}
          description={t('empty.text')}
          titleComponent="h3"
          actions={
            <Button variant="contained" href="#fm-h">
              {t('empty.action')}
            </Button>
          }
        />
      );
    }
    return (
      <>
        <DataTable
          caption={t('title')}
          columns={columns}
          rows={list.items}
          rowKey={(row) => row.id}
          cardLabel={(row) => t('card', { protocol: row.protocol })}
          renderCard={(row) => (
            <>
              <Box
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  gap: 1,
                }}
              >
                <Typography variant="subtitle2" component="span">
                  {row.protocol}
                </Typography>
                <Typography variant="caption" component="span" sx={{ color: 'text.secondary' }}>
                  <DateText value={row.createdAt} withTime zoneMarker={false} />
                </Typography>
              </Box>
              <Typography variant="subtitle1" component="p" sx={{ fontWeight: 600 }}>
                {row.subject}
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                <RequestStatusBadge status={row.status} />
                <DataAccessBadge access={row.dataAccess} />
              </Box>
              {canWithdraw(row) ? withdrawButton(row, false) : null}
            </>
          )}
        />
        {pageCount(list.total, PAGE_SIZE) > 1 ? (
          <Pager
            page={page}
            pageCount={pageCount(list.total, PAGE_SIZE)}
            summary={t('range', {
              from: (page - 1) * PAGE_SIZE + 1,
              to: (page - 1) * PAGE_SIZE + list.items.length,
              total: list.total,
            })}
            onChange={setPage}
          />
        ) : null}
      </>
    );
  };

  return (
    <Card
      component="section"
      id="mine"
      aria-labelledby="mine-h"
      sx={(theme) => ({ p: { xs: 2, sm: 3 }, scrollMarginTop: theme.spacing(10) })}
    >
      <Stack spacing={2}>
        <Box>
          <Typography ref={heading} id="mine-h" variant="h3" component="h2" tabIndex={-1}>
            {t('title')}
          </Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {t('description')}
          </Typography>
        </Box>
        {body()}
      </Stack>
      <ConfirmDialog
        open={withdrawal !== null}
        title={t('dialog.title')}
        description={t.rich('dialog.text', { strong: (chunks) => <strong>{chunks}</strong> })}
        consequences={[
          { icon: CheckCircleOutlined, text: t('dialog.stays') },
          { icon: LockOutlined, text: t('dialog.again') },
        ]}
        confirmLabel={t('dialog.confirm')}
        busy={withdrawal?.busy ?? false}
        busyLabel={t('dialog.busy')}
        errorTitle={withdrawal?.failure?.title}
        error={withdrawal?.failure?.text ?? null}
        onConfirm={() => void withdraw()}
        onClose={() => setWithdrawal(null)}
      >
        {withdrawal ? (
          <Box sx={{ mt: 1.5, p: 1.5, borderRadius: 1, bgcolor: 'background.muted' }}>
            <Typography variant="subtitle2" component="p">
              {withdrawal.row.protocol}
            </Typography>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              {withdrawal.row.subject}
            </Typography>
          </Box>
        ) : null}
      </ConfirmDialog>
      <Toast message={toast} onClose={() => setToast(null)} />
    </Card>
  );
}
