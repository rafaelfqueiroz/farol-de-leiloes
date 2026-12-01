'use client';

import CloudDownloadOutlined from '@mui/icons-material/CloudDownloadOutlined';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import DataTable, { type DataColumn } from '@/app/components/patterns/DataTable';
import DateText from '@/app/components/patterns/DateText';
import EmptyState from '@/app/components/patterns/EmptyState';
import ErrorState from '@/app/components/patterns/ErrorState';
import PageHeader from '@/app/components/patterns/PageHeader';
import PageShell from '@/app/components/patterns/PageShell';
import Pager from '@/app/components/patterns/Pager';
import StatusBadge from '@/app/components/patterns/StatusBadge';
import { useApiResource } from '@/app/components/plans/use-api-resource';
import { AdminAccessDenied } from '@/app/components/RequireAdmin';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { formatDate, instantToWallClock, wallClockToCalendar, weekdayOf } from '@/lib/dates';
import { formatCount } from '@/lib/numbers';
import { pageCount } from '@/lib/pagination';
import ImportRunReasons from './ImportRunReasons';
import { listApplied, listRead, reasonsOf, resultOf, type RunReasons } from './import-run-view';
import { importRunsPageSchema, importRunsPath, PAGE_SIZE, type ImportRun } from './import-runs-api';

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** A value the run does not have: a dash on screen, words for a screen reader. */
function Missing({ label }: { label: string }) {
  const t = useTranslations('adminImports');
  return (
    <>
      <Box component="span" aria-hidden sx={{ color: 'text.secondary' }}>
        {t('dash')}
      </Box>
      <Box component="span" sx={visuallyHidden}>
        {label}
      </Box>
    </>
  );
}

function ResultBadges({ run }: { run: ImportRun }) {
  const t = useTranslations('adminImports');
  const { key, tone } = resultOf(run);
  return <StatusBadge status={tone} label={t(`outcome.${key}`)} />;
}

function BlockedBadge() {
  const t = useTranslations('adminImports');
  return <StatusBadge status="warning" label={t('blockedBadge')} />;
}

/** The weekday of the run's day, with "feriado" for a no-update national holiday. */
function useDayName() {
  const t = useTranslations('adminImports');
  // DS-20: the short names are also the maintenance notice's, so they live in `common`
  const tShort = useTranslations('common.weekdayShort');
  return (run: ImportRun, length: 'weekdayShort' | 'weekdayLong') => {
    const key = WEEKDAYS[weekdayOf(run.brasiliaDate)] ?? 'sun';
    const day = length === 'weekdayShort' ? tShort(key) : t(`weekdayLong.${key}`);
    return run.nationalHoliday ? t('holiday', { day }) : day;
  };
}

/** A time of the run; one on another day than the run's own carries its date. */
function Clock({ value, day }: { value: string; day: string }) {
  const sameDay = wallClockToCalendar(instantToWallClock(value)) === day;
  return <DateText value={value} zoneMarker={false} timeOnly={sameDay} withTime={!sameDay} />;
}

/**
 * Start and end as Brasília times. The zone is said once for all of them (DS-29, BR-003-23): by
 * the column header in the table, by the line above the cards.
 */
function Span({ run, card = false }: { run: ImportRun; card?: boolean }) {
  const t = useTranslations('adminImports');
  const day = run.brasiliaDate;
  const start = () => <Clock value={run.startedAt} day={day} />;
  const ended = run.endedAt;
  if (run.inProgress || ended === null) {
    return card ? (
      <>{t.rich('cardSpanOpen', { start })}</>
    ) : (
      <>
        {t.rich('spanOpen', { start })}
        <Box component="span" sx={visuallyHidden}>
          {t('inProgressSr')}
        </Box>
      </>
    );
  }
  const end = () => <Clock value={ended} day={day} />;
  return <>{t.rich('span', { start, end })}</>;
}

function Fact({ term, wide, children }: { term: string; wide?: boolean; children: ReactNode }) {
  return (
    <Box sx={{ minWidth: 0, ...(wide ? { gridColumn: 'span 2' } : {}) }}>
      <Typography variant="caption" component="dt" sx={{ color: 'text.secondary' }}>
        {term}
      </Typography>
      <Typography
        variant="subtitle2"
        component="dd"
        sx={(theme) => ({
          m: 0,
          fontWeight: theme.typography.button.fontWeight,
          fontVariantNumeric: 'tabular-nums',
        })}
      >
        {children}
      </Typography>
    </Box>
  );
}

function RunCard({ run, reasons }: { run: ImportRun; reasons: RunReasons | null }) {
  const t = useTranslations('adminImports');
  const dayName = useDayName();
  const applied = listApplied(run);
  const read = listRead(run);

  return (
    <>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          columnGap: 1.5,
          rowGap: 1,
        }}
      >
        <Box>
          <Typography variant="h5" component="p">
            <DateText value={run.brasiliaDate} />
          </Typography>
          <Typography variant="caption" component="p" sx={{ color: 'text.secondary' }}>
            {dayName(run, 'weekdayLong')}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          <ResultBadges run={run} />
          {run.blocked ? <BlockedBadge /> : null}
        </Box>
      </Box>
      <Typography
        variant="body2"
        sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}
      >
        <Span run={run} card />
      </Typography>
      {applied || read ? (
        <Box
          component="dl"
          sx={{
            m: 0,
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            columnGap: 1.5,
            rowGap: 1.25,
          }}
        >
          <Fact term={t('card.list')} wide>
            {run.listGeneratedOn ? (
              <DateText value={run.listGeneratedOn} />
            ) : (
              <Missing label={t('noData')} />
            )}
          </Fact>
          <Fact term={t('card.rows')}>{formatCount(run.rowCount)}</Fact>
          {applied ? (
            <>
              <Fact term={t('card.new')}>{formatCount(run.newCount)}</Fact>
              <Fact term={t('card.changed')}>{formatCount(run.changedCount)}</Fact>
              <Fact term={t('card.unavailable')}>{formatCount(run.unavailableCount)}</Fact>
              <Fact term={t('card.active')}>{formatCount(run.activeCount)}</Fact>
              <Fact term={t('card.collected')}>{formatCount(run.detailsCollected)}</Fact>
              <Fact term={t('card.failed')}>{formatCount(run.detailsFailed)}</Fact>
            </>
          ) : null}
        </Box>
      ) : null}
      {reasons ? (
        <ImportRunReasons brasiliaDate={run.brasiliaDate} reasons={reasons} layout="card" />
      ) : null}
    </>
  );
}

/**
 * SPEC-004 BR-004-27, BR-004-28 (frame of /admin/imports, approved on #4): the daily Import Runs,
 * newest first, 20 a page. Read-only: nothing here runs, filters or exports (out of scope).
 */
export default function ImportRunsPage() {
  const t = useTranslations('adminImports');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const errorMessage = useApiErrorMessage();
  const dayName = useDayName();
  const reasonText = useTranslations('adminImports.reasonText');
  const [page, setPage] = useState(1);
  const { state, reload } = useApiResource<unknown>(importRunsPath(page));
  const parsed = state.name === 'ready' ? importRunsPageSchema.safeParse(state.data) : null;
  const list = parsed?.success ? parsed.data : null;
  const error = state.name === 'error' ? state.error : null;

  // BR-004-28: the API's refusal shows the same screen a non-admin gets
  if (error instanceof ApiError && error.code === 'FORBIDDEN') return <AdminAccessDenied />;

  const reasons = (run: ImportRun) => reasonsOf(run, (key) => reasonText(key));
  const missing = <Missing label={t('noData')} />;
  const figures = (run: ImportRun, value: () => string) => (listApplied(run) ? value() : missing);

  const columns: DataColumn<ImportRun>[] = [
    {
      id: 'date',
      header: t('columns.date'),
      headerNote: t('columns.dateNote'),
      width: 13,
      cell: (run) => (
        <>
          <DateText value={run.brasiliaDate} />
          <Typography
            variant="caption"
            component="span"
            sx={{ display: 'block', color: 'text.secondary' }}
          >
            {dayName(run, 'weekdayShort')}
          </Typography>
        </>
      ),
    },
    {
      id: 'outcome',
      header: t('columns.outcome'),
      width: 17.75,
      cell: (run) => <ResultBadges run={run} />,
    },
    {
      id: 'span',
      header: t('columns.span'),
      headerNote: t('columns.spanNote'),
      width: 12.5,
      cell: (run) => <Span run={run} />,
    },
    {
      id: 'list',
      header: t('columns.list'),
      width: 12.5,
      cell: (run) => (run.listGeneratedOn ? <DateText value={run.listGeneratedOn} /> : missing),
    },
    {
      id: 'rows',
      header: t('columns.rows'),
      width: 8,
      align: 'right',
      cell: (run) => (listRead(run) ? formatCount(run.rowCount) : missing),
    },
    {
      id: 'counts',
      header: t('columns.counts'),
      width: 18.5,
      align: 'right',
      cell: (run) =>
        figures(run, () =>
          t('triple', {
            new: formatCount(run.newCount),
            changed: formatCount(run.changedCount),
            unavailable: formatCount(run.unavailableCount),
          }),
        ),
    },
    {
      id: 'active',
      header: t('columns.active'),
      width: 9,
      align: 'right',
      cell: (run) => figures(run, () => formatCount(run.activeCount)),
    },
    {
      id: 'details',
      header: t('columns.details'),
      width: 11.5,
      align: 'right',
      cell: (run) =>
        figures(run, () =>
          t('pair', {
            collected: formatCount(run.detailsCollected),
            failed: formatCount(run.detailsFailed),
          }),
        ),
    },
    {
      id: 'blocked',
      header: t('columns.blocked'),
      width: 14.5,
      cell: (run) => (run.blocked ? <BlockedBadge /> : <Missing label={t('notBlocked')} />),
    },
  ];

  const table = (more: {
    rows: readonly ImportRun[];
    footer?: ReactNode;
    cardsHeader?: ReactNode;
    cardsFooter?: ReactNode;
    loading?: { label: string; rows: number; cards: number };
  }) => (
    <DataTable
      caption={t('caption')}
      columns={columns}
      wide={{ regionLabel: t('region') }}
      rowKey={(run) => run.brasiliaDate}
      cardLabel={(run) => t('card.label', { date: formatDate(run.brasiliaDate) })}
      renderCard={(run) => <RunCard run={run} reasons={reasons(run)} />}
      rowDetail={(run) => {
        const why = reasons(run);
        return why ? (
          <ImportRunReasons brasiliaDate={run.brasiliaDate} reasons={why} layout="row" />
        ) : null;
      }}
      {...more}
    />
  );

  let body;
  if (state.name === 'error' || parsed?.success === false) {
    // AR-39: the catalogue's text for the code; never what the server or the exception said
    const code = error instanceof ApiError ? error.code : null;
    body = (
      <Card>
        <ErrorState
          title={t('error.title')}
          message={code ? errorMessage(error) : tErrors('UNKNOWN')}
          code={code ?? undefined}
          onRetry={() => void reload()}
        />
      </Card>
    );
  } else if (!list) {
    body = table({ rows: [], loading: { label: t('loading'), rows: 7, cards: 3 } });
  } else if (list.total === 0) {
    body = (
      <Card>
        <EmptyState
          icon={CloudDownloadOutlined}
          title={t('empty.title')}
          description={t('empty.text')}
        />
      </Card>
    );
  } else {
    const pages = pageCount(list.total, PAGE_SIZE);
    const pager = (numbered: boolean) =>
      pages > 1 ? (
        <Pager
          numbered={numbered}
          page={page}
          pageCount={pages}
          summary={t('range', {
            from: (page - 1) * PAGE_SIZE + 1,
            to: (page - 1) * PAGE_SIZE + list.items.length,
            total: list.total,
          })}
          onChange={setPage}
        />
      ) : null;
    body = table({
      rows: list.items,
      footer: pager(true),
      cardsHeader: (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {tCommon('brasiliaTimeNote')}
        </Typography>
      ),
      cardsFooter: pager(false),
    });
  }

  return (
    <PageShell width="app">
      <PageHeader title={t('title')} summary={t('summary')} />
      {body}
    </PageShell>
  );
}
