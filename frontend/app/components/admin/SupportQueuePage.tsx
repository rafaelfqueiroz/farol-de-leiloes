'use client';

import InboxOutlined from '@mui/icons-material/InboxOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import MuiLink from '@mui/material/Link';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import DataTable, { type DataColumn } from '@/app/components/patterns/DataTable';
import DateText from '@/app/components/patterns/DateText';
import EmptyState from '@/app/components/patterns/EmptyState';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import PageHeader from '@/app/components/patterns/PageHeader';
import PageShell from '@/app/components/patterns/PageShell';
import Pager from '@/app/components/patterns/Pager';
import { useApiResource } from '@/app/components/plans/use-api-resource';
import { DataAccessBadge, RequestStatusBadge } from '@/app/components/support/badges';
import { pageCount } from '@/lib/pagination';
import {
  ADMIN_SUPPORT_API,
  adminPageSchema,
  PAGE_SIZE,
  STATUS_FILTERS,
  type AdminSummary,
  type StatusFilter,
} from './support-admin-api';

/**
 * SPEC-009 BR-009-12 (frames of /admin/support, approved on #9): the support queue, newest first,
 * the open ones by default. The protocol opens the request; subject, name and address are text.
 */
export default function SupportQueuePage() {
  const t = useTranslations('adminSupport.queue');
  const tCommon = useTranslations('common');
  const [{ filter, page }, setView] = useState<{ filter: StatusFilter; page: number }>({
    filter: 'open',
    page: 1,
  });
  const { state, reload } = useApiResource<unknown>(ADMIN_SUPPORT_API.list(filter, page));
  const parsed = state.name === 'ready' ? adminPageSchema.safeParse(state.data) : null;
  const list = parsed?.success ? parsed.data : null;

  const show = (next: StatusFilter) => setView({ filter: next, page: 1 });
  const who = (row: AdminSummary) => row.requester.name ?? tCommon('notInformed');

  const protocol = (row: AdminSummary) => (
    <MuiLink
      component={Link}
      href={`/admin/support/${encodeURIComponent(row.id)}`}
      underline="always"
      variant="subtitle2"
      sx={(theme) => ({
        display: 'inline-flex',
        alignItems: 'center',
        minHeight: theme.spacing(5.5),
        whiteSpace: 'nowrap',
      })}
    >
      {row.protocol}
    </MuiLink>
  );

  const columns: DataColumn<AdminSummary>[] = [
    { id: 'protocol', header: t('columns.protocol'), cell: protocol, width: 19 },
    {
      id: 'requester',
      header: t('columns.requester'),
      cell: (row) => (
        <>
          {who(row)}
          <Typography variant="caption" component="div" sx={{ color: 'text.secondary' }}>
            {row.requester.email}
          </Typography>
        </>
      ),
      width: 27,
    },
    { id: 'subject', header: t('columns.subject'), cell: (row) => row.subject },
    {
      id: 'createdAt',
      header: t('columns.createdAt'),
      cell: (row) => <DateText value={row.createdAt} />,
      width: 14,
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
  ];

  let body;
  if (state.name === 'error' || parsed?.success === false) {
    body = (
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
  } else if (!list) {
    body = (
      <Stack spacing={1} role="status">
        <Box component="span" sx={visuallyHidden}>
          {t('loading')}
        </Box>
        {[0, 1, 2, 3, 4].map((index) => (
          <Skeleton key={index} variant="rounded" height={44} aria-hidden />
        ))}
      </Stack>
    );
  } else if (list.total === 0) {
    body = (
      <EmptyState
        icon={InboxOutlined}
        title={t(`empty.${filter}.title`)}
        description={t(`empty.${filter}.text`)}
        titleComponent="h3"
        actions={
          filter === 'all' ? undefined : (
            <Button variant="outlined" onClick={() => show('all')}>
              {t('seeAll')}
            </Button>
          )
        }
      />
    );
  } else {
    const pages = pageCount(list.total, PAGE_SIZE);
    body = (
      <>
        <DataTable
          caption={t('caption')}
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
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1,
                }}
              >
                {protocol(row)}
                <Typography variant="caption" component="span" sx={{ color: 'text.secondary' }}>
                  <DateText value={row.createdAt} withTime zoneMarker={false} />
                </Typography>
              </Box>
              <Typography variant="subtitle1" component="p" sx={{ fontWeight: 600 }}>
                {row.subject}
              </Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                {t('requester', { name: who(row), email: row.requester.email ?? '' })}
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                <RequestStatusBadge status={row.status} />
                <DataAccessBadge access={row.dataAccess} />
              </Box>
            </>
          )}
        />
        {pages > 1 ? (
          <Pager
            page={page}
            pageCount={pages}
            summary={t('range', {
              from: (page - 1) * PAGE_SIZE + 1,
              to: (page - 1) * PAGE_SIZE + list.items.length,
              total: list.total,
            })}
            onChange={(next) => setView({ filter, page: next })}
          />
        ) : null}
      </>
    );
  }

  return (
    <PageShell width="app">
      <PageHeader title={t('title')} summary={t('summary')} />
      <Card component="section" aria-labelledby="rq-h" sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <Box>
            <Typography id="rq-h" variant="h3" component="h2">
              {t('heading')}
            </Typography>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {tCommon('brasiliaTimeNote')}
            </Typography>
          </Box>
          <Box>
            <ToggleButtonGroup
              exclusive
              color="primary"
              value={filter}
              aria-label={t('filter.label')}
              onChange={(_event, next: StatusFilter | null) => {
                if (next) show(next);
              }}
              sx={{ flexWrap: 'wrap' }}
            >
              {STATUS_FILTERS.map((value) => (
                <ToggleButton key={value} value={value}>
                  {t(`filter.${value}`)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
          {body}
        </Stack>
      </Card>
    </PageShell>
  );
}
