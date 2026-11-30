'use client';

import ErrorOutlineOutlined from '@mui/icons-material/ErrorOutlineOutlined';
import PeopleOutlined from '@mui/icons-material/PeopleOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import BusyButton from '@/app/components/patterns/BusyButton';
import DataTable, { type DataColumn } from '@/app/components/patterns/DataTable';
import DateText from '@/app/components/patterns/DateText';
import EmptyState from '@/app/components/patterns/EmptyState';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import PageHeader from '@/app/components/patterns/PageHeader';
import PageShell from '@/app/components/patterns/PageShell';
import Pager from '@/app/components/patterns/Pager';
import { useApiResource, type Resource } from '@/app/components/plans/use-api-resource';
import { useAuth } from '@/app/contexts/AuthContext';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { pageCount } from '@/lib/pagination';
import AccountStatusBadge from './AccountStatusBadge';
import {
  ACCOUNTS_API,
  accountsPageSchema,
  PAGE_SIZE,
  SEARCH_LENGTH,
  searchTermsLength,
  type AccountSummary,
} from './accounts-api';
import { lastSearchOf, rememberSearch } from './last-search';

type Submitted = { terms: string; page: number } | null;

/** Codes whose own text says less than "try again in a moment". */
const GENERIC_FAILURES = new Set(['BACKEND_UNAVAILABLE', 'INTERNAL_ERROR', 'UNKNOWN']);

function Results({
  search,
  state,
  retry,
  onPage,
}: {
  search: NonNullable<Submitted>;
  state: Resource<unknown>;
  retry: () => void;
  onPage: (page: number) => void;
}) {
  const t = useTranslations('adminAccounts.results');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const parsed = state.name === 'ready' ? accountsPageSchema.safeParse(state.data) : null;
  const list = parsed?.success ? parsed.data : null;
  const code = state.name === 'error' && state.error instanceof ApiError ? state.error.code : null;

  const name = (row: AccountSummary) => row.name ?? tCommon('notInformed');
  const open = (row: AccountSummary, small: boolean) => (
    <Button
      variant="outlined"
      size={small ? 'small' : 'medium'}
      component={Link}
      href={`/admin/accounts/${encodeURIComponent(row.id)}`}
      aria-label={t('openLabel', { name: name(row) })}
    >
      {t('open')}
    </Button>
  );

  const columns: DataColumn<AccountSummary>[] = [
    { id: 'name', header: t('columns.name'), cell: name, width: 28 },
    { id: 'email', header: t('columns.email'), cell: (row) => row.email },
    {
      id: 'createdAt',
      header: t('columns.createdAt'),
      cell: (row) => <DateText value={row.createdAt} />,
      width: 15,
    },
    {
      id: 'status',
      header: t('columns.status'),
      cell: (row) => <AccountStatusBadge status={row.status} />,
      width: 18,
    },
    { id: 'action', header: t('columns.action'), cell: (row) => open(row, true), width: 18 },
  ];

  let body;
  if (state.name === 'error' || parsed?.success === false) {
    body = (
      <InlineAlert
        severity="error"
        role="alert"
        title={t('failed.title')}
        action={
          <Button variant="outlined" onClick={retry}>
            {tCommon('retryAgain')}
          </Button>
        }
      >
        {code === null || GENERIC_FAILURES.has(code)
          ? t('failed.text')
          : apiErrorMessage(state.name === 'error' ? state.error : null)}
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
        icon={SearchOutlined}
        title={t('empty.title', { terms: search.terms })}
        description={t('empty.text')}
        titleComponent="h2"
      />
    );
  } else {
    const pages = pageCount(list.total, PAGE_SIZE);
    body = (
      <>
        <Box>
          <Typography id="results-h" variant="h3" component="h2" sx={{ overflowWrap: 'anywhere' }}>
            {t('title', { terms: search.terms })}
          </Typography>
          <Typography variant="body2" role="status" sx={{ color: 'text.secondary' }}>
            {t('count', { shown: list.items.length, total: list.total })}
          </Typography>
        </Box>
        <DataTable
          caption={t('caption')}
          columns={columns}
          rows={list.items}
          rowKey={(row) => row.id}
          cardLabel={name}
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
                <Typography variant="subtitle1" component="span" sx={{ fontWeight: 600 }}>
                  {name(row)}
                </Typography>
                <AccountStatusBadge status={row.status} />
              </Box>
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                {row.email}
              </Typography>
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                {t.rich('createdOn', { date: () => <DateText value={row.createdAt} /> })}
              </Typography>
              {open(row, false)}
            </>
          )}
        />
        {pages > 1 ? (
          <Pager
            page={search.page}
            pageCount={pages}
            summary={t('range', {
              from: (search.page - 1) * PAGE_SIZE + 1,
              to: (search.page - 1) * PAGE_SIZE + list.items.length,
              total: list.total,
            })}
            onChange={onPage}
          />
        ) : null}
      </>
    );
  }

  return (
    <Card component="section" aria-label={t('region')} sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={2}>{body}</Stack>
    </Card>
  );
}

/**
 * SPEC-009 BR-009-13, BR-009-14 (frames of /admin/accounts, approved on #9): search by name or
 * email. Nothing is listed before a search, a search under 3 characters is never sent, and each one
 * that is sent is logged by the API. The terms stay out of the page address (SC-15).
 */
export default function AccountSearchPage() {
  const { user } = useAuth();
  const adminId = user?._id ?? '';
  // what one admin typed and found is never on screen for another (SC-15)
  return <Search key={adminId} adminId={adminId} />;
}

function Search({ adminId }: { adminId: string }) {
  const t = useTranslations('adminAccounts');
  const [submitted, setSubmitted] = useState<Submitted>(() => lastSearchOf(adminId));
  const [typed, setTyped] = useState(() => lastSearchOf(adminId)?.terms ?? '');
  const [error, setError] = useState<string | null>(null);
  const { state, reload } = useApiResource<unknown>(
    submitted ? ACCOUNTS_API.search(submitted.terms, submitted.page) : null,
  );

  const show = (terms: string, page: number) => {
    rememberSearch({ adminId, terms, page });
    setSubmitted({ terms, page });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // the busy button still submits: a second search would be a second log entry (BR-009-14)
    if (submitted !== null && state.name === 'loading') return;
    const terms = typed.trim();
    const length = searchTermsLength(terms);
    if (length < SEARCH_LENGTH.min) return setError(t('search.tooShort'));
    if (length > SEARCH_LENGTH.max) return setError(t('search.tooLong'));
    setError(null);
    // the same search asked again is a new search (and a new log entry, BR-009-14)
    if (submitted?.terms === terms && submitted.page === 1) void reload();
    else show(terms, 1);
  };

  return (
    <PageShell width="app">
      <PageHeader title={t('title')} summary={t('summary')} />
      <Box
        component="form"
        role="search"
        noValidate
        onSubmit={submit}
        sx={{
          display: 'flex',
          flexDirection: { xs: 'column', sm: 'row' },
          alignItems: { xs: 'stretch', sm: 'flex-start' },
          gap: 1.5,
        }}
      >
        <TextField
          fullWidth
          label={t('search.label')}
          value={typed}
          autoComplete="off"
          onChange={(event) => {
            setTyped(event.target.value);
            setError(null);
          }}
          error={error !== null}
          helperText={
            error ? (
              <Box component="span" role="alert" sx={{ display: 'flex', gap: 0.5 }}>
                <ErrorOutlineOutlined aria-hidden fontSize="small" />
                <span>{error}</span>
              </Box>
            ) : (
              t('search.help')
            )
          }
        />
        <BusyButton
          type="submit"
          variant="contained"
          startIcon={<SearchOutlined />}
          busy={submitted !== null && state.name === 'loading'}
          busyLabel={t('search.busy')}
          sx={(theme) => ({ flexShrink: 0, minHeight: theme.spacing(6) })}
        >
          {t('search.submit')}
        </BusyButton>
      </Box>
      {submitted ? (
        <Results
          search={submitted}
          state={state}
          retry={() => void reload()}
          onPage={(page) => show(submitted.terms, page)}
        />
      ) : (
        <Card sx={{ p: { xs: 2, sm: 3 } }}>
          <EmptyState
            icon={PeopleOutlined}
            title={t('initial.title')}
            description={t('initial.text')}
          />
        </Card>
      )}
    </PageShell>
  );
}
