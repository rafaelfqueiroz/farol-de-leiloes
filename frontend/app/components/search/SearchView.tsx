'use client';

import SearchOutlined from '@mui/icons-material/SearchOutlined';
import BookmarkBorderOutlined from '@mui/icons-material/BookmarkBorderOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import type { SxProps, Theme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import AuctionCard from '@/app/components/AuctionCard';
import { useAuctionLabels } from '@/app/components/auction/labels';
import { useAccountPrompt } from '@/app/components/account/AccountPrompt';
import AppliedFilterChips, {
  type AppliedFilter,
} from '@/app/components/patterns/AppliedFilterChips';
import DateText from '@/app/components/patterns/DateText';
import EmptyState from '@/app/components/patterns/EmptyState';
import FilterPanel from '@/app/components/patterns/FilterPanel';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import PageHeader from '@/app/components/patterns/PageHeader';
import PageShell from '@/app/components/patterns/PageShell';
import Pager from '@/app/components/patterns/Pager';
import Toast from '@/app/components/patterns/Toast';
import { useAuth } from '@/app/contexts/AuthContext';
import { useFavorites } from '@/app/contexts/FavoritesContext';
import {
  SavedFiltersProvider,
  useSavedFilters,
  type SavedFilter,
} from '@/app/contexts/SavedFiltersContext';
import type { AuctionRecord } from '@/lib/auction';
import { readApiError, useApiErrorMessage } from '@/lib/api-error';
import { formatMoney } from '@/lib/money';
import { pageCount, type Paginated } from '@/lib/pagination';
import { reportClientError } from '@/lib/report-client-error';
import {
  EMPTY_SEARCH,
  PAGE_SIZES,
  SORTS,
  changeSearch,
  countApplied,
  parseSearchParams,
  toApiQuery,
  toPageQuery,
  type FilterKey,
  type SearchState,
} from '@/lib/search-query';
import SaveFilterDialog from './SaveFilterDialog';
import AppliedSavedFilterNotice from './AppliedSavedFilterNotice';
import SavedFiltersPicker from './SavedFiltersPicker';
import SearchFilterFields from './SearchFilterFields';
import SearchResultsSkeleton, { resultsGridSx } from './SearchResultsSkeleton';
import { searchFromFilterData } from './saved-filter-search';
import {
  createOptionsLookup,
  onLatest,
  useLatest,
  withoutFilterWithNeighborhoods,
} from './search-options';

export interface SearchViewProps {
  /** When the last daily update finished (an ISO instant), or null before the first one. */
  updatedAt: string | null;
}

type Loaded = { key: string; data: Paginated<AuctionRecord> } | { key: string; error: string };

/**
 * How long the phone dialog waits after a change before it asks how many properties it finds. The
 * tests import it to move their fake clock by exactly this much.
 */
export const COUNT_DELAY_MS = 300;

function pathOf(search: SearchState): string {
  const query = toPageQuery(search);
  return query === '' ? '/search' : `/search?${query}`;
}

/**
 * SPEC-005 (BR-005-01..BR-005-17): the public search. The URL is the only state: every filter, the
 * sort, the page and the page size are read from it and every change writes it back (so a result
 * can be shared and Back works); nothing here is kept apart from it except what a person is still
 * typing. Results load in the browser, through the BFF, for visitors and accounts alike (SC-04's
 * per-address limit counts them as one kind of caller).
 */
function SearchPage({ updatedAt }: SearchViewProps) {
  const t = useTranslations('search');
  const tCard = useTranslations('auctionCard');
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const apiErrorMessage = useApiErrorMessage();
  const labels = useAuctionLabels();
  const { isAuthenticated } = useAuth();
  const { accountKey } = useSavedFilters();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { show: showAccountPrompt, prompt: accountPrompt } = useAccountPrompt();

  const lookup = useMemo(() => createOptionsLookup(), []);
  const search = useMemo(() => parseSearchParams(searchParams), [searchParams]);
  // BR-005-09: what a change that waited for a neighborhood check is applied to: the search as it
  // is when the check ends, not as it was when the person asked
  const latestSearch = useLatest(search);
  const apiQuery = toApiQuery(search);
  const applied = countApplied(search);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // bumped by "Tentar de novo": the same search asked again
  const [attempt, setAttempt] = useState(0);
  const key = `${apiQuery}#${attempt}`;
  const view = loaded?.key === key ? loaded : null;

  useEffect(() => {
    let current = true;
    const load = async () => {
      try {
        const response = await fetch(`/api/search?${apiQuery}`);
        if (!response.ok) throw await readApiError(response);
        const data = (await response.json()) as Paginated<AuctionRecord>;
        if (!current) return;
        if (data.items.length === 0 && data.total > 0 && search.page > 1) {
          // a page past the end (a stale link, a list that got shorter): the last one
          window.history.replaceState(
            null,
            '',
            pathOf({ ...search, page: pageCount(data.total, search.pageSize) }),
          );
          return;
        }
        setLoaded({ key, data });
      } catch (error: unknown) {
        if (!current) return;
        reportClientError(error, { where: 'SearchView.load' });
        setLoaded({ key, error: apiErrorMessage(error) });
      }
    };
    void load();
    return () => {
      current = false;
    };
  }, [apiQuery, key, search, apiErrorMessage]);

  const navigate = (next: SearchState, { toTop = false } = {}) => {
    // An address the page is already on is no new place: no history entry for Back to step over
    // (Back means "the search before this one"), and no scroll.
    const query = searchParams.toString();
    const target = pathOf(next);
    if (target === (query === '' ? pathname : `${pathname}?${query}`)) return;
    // The App Router follows `pushState` (usePathname and useSearchParams update at once), so a
    // filter changes the address without asking the server for the page again.
    window.history.pushState(null, '', target);
    if (toTop) {
      // WCAG 2.3.3: the page moves at once for a person who asked for less motion
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    }
  };
  // `next` is complete (a change already made on `search` or on a draft): only the page is left
  // to decide, and the neighborhoods it carries are the ones already checked.
  const apply = (next: SearchState) =>
    navigate(changeSearch(latestSearch(), next, next.neighborhood));

  // --- the phone dialog: how many properties would the draft find ---
  const [draft, setDraft] = useState<SearchState | null>(null);
  const [counted, setCounted] = useState<{ key: string; total: number | null } | null>(null);
  const draftKey = draft === null ? null : toApiQuery({ ...draft, page: 1, pageSize: 1 });
  useEffect(() => {
    if (draftKey === null) return;
    let current = true;
    const timer = setTimeout(async () => {
      let total: number | null = null;
      try {
        const response = await fetch(`/api/search?${draftKey}`);
        if (response.ok) total = ((await response.json()) as Paginated<AuctionRecord>).total;
      } catch {
        // the button says "Ver imóveis" without a number
      }
      if (current) setCounted({ key: draftKey, total });
    }, COUNT_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [draftKey]);
  const draftCount = counted !== null && counted.key === draftKey ? counted.total : null;

  // --- saving ---
  const [saveOpen, setSaveOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const askToSave = () => {
    if (isAuthenticated) setSaveOpen(true);
    else showAccountPrompt('search');
  };
  const saveButton = (sx?: SxProps<Theme>) => (
    <Button variant="outlined" startIcon={<BookmarkBorderOutlined />} onClick={askToSave} sx={sx}>
      {t('saved.save')}
    </Button>
  );

  // --- the applied filters, as chips ---
  const chips: AppliedFilter[] = [];
  const removeFilter = (filterKey: FilterKey, value?: string) =>
    void onLatest(latestSearch, (base) =>
      withoutFilterWithNeighborhoods(lookup, base, filterKey, value),
    ).then(apply);
  const chip = (id: string, label: string, filterKey: FilterKey, value?: string) =>
    chips.push({
      id,
      label,
      onRemove: () => removeFilter(filterKey, value),
    });
  if (search.state !== null) chip('state', t('chips.state', { value: search.state }), 'state');
  for (const city of search.city)
    chip(`city:${city}`, t('chips.city', { value: city }), 'city', city);
  for (const name of search.neighborhood) {
    chip(`neighborhood:${name}`, t('chips.neighborhood', { value: name }), 'neighborhood', name);
  }
  for (const type of search.propertyType) {
    chip(`propertyType:${type}`, t('chips.propertyType', { value: type }), 'propertyType', type);
  }
  for (const modality of search.modality) {
    chip(
      `modality:${modality}`,
      t('chips.modality', { value: labels.modality(modality) }),
      'modality',
      modality,
    );
  }
  if (search.minPrice !== null) {
    chip('minPrice', t('chips.minPrice', { value: formatMoney(search.minPrice) }), 'minPrice');
  }
  if (search.maxPrice !== null) {
    chip('maxPrice', t('chips.maxPrice', { value: formatMoney(search.maxPrice) }), 'maxPrice');
  }
  if (search.minDiscount !== null) {
    chip(
      'minDiscount',
      t('chips.minDiscount', {
        value: t('filters.minDiscount.option', { percent: search.minDiscount }),
      }),
      'minDiscount',
    );
  }
  for (const method of search.paymentMethods) {
    chip(
      `paymentMethods:${method}`,
      t('chips.paymentMethods', { value: labels.paymentMethod(method) }),
      'paymentMethods',
      method,
    );
  }
  if (search.occupancy !== null) {
    chip(
      'occupancy',
      t('chips.occupancy', { value: tCard(`occupancy.${search.occupancy}`) }),
      'occupancy',
    );
  }

  const emptyFilters: SearchState = {
    ...EMPTY_SEARCH,
    sort: search.sort,
    pageSize: search.pageSize,
  };
  const clear = () => apply(emptyFilters);
  // SPEC-007 frame s7: the saved filter the person chose last; its notice shows only while the
  // search still asks for exactly it (a change of any filter clears the notice)
  const [pickedFilter, setPickedFilter] = useState<SavedFilter | null>(null);
  // SC-02: the confirmation and the picked filter belong to the account that made them. They are
  // reset while rendering when it changes, the same comparison SaveFilterDialog makes.
  const account = isAuthenticated ? accountKey : null;
  const [seenAccount, setSeenAccount] = useState(account);
  if (seenAccount !== account) {
    setSeenAccount(account);
    setToast(null);
    setPickedFilter(null);
  }
  const asksForPicked =
    pickedFilter !== null &&
    toApiQuery({ ...searchFromFilterData(pickedFilter.filters, search), page: 1 }) ===
      toApiQuery({ ...search, page: 1 });

  // --- results ---
  const data = view !== null && 'data' in view ? view.data : null;
  const failure = view !== null && 'error' in view ? view.error : null;

  const header = (
    <Box
      sx={(theme) => ({
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5,
        [theme.breakpoints.up('sm')]: {
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
        },
      })}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, minWidth: 0 }}>
        {data !== null ? (
          <Typography variant="h4" component="h2">
            {t('results', { count: data.total })}
          </Typography>
        ) : (
          <Typography component="h2" sx={visuallyHidden}>
            {view === null ? t('loading') : t('resultsHeading')}
          </Typography>
        )}
        {data !== null && updatedAt !== null ? (
          <Typography variant="caption" color="text.secondary">
            {t.rich('updatedAt', { date: () => <DateText value={updatedAt} withTime /> })}
          </Typography>
        ) : null}
      </Box>
      <TextField
        select
        label={t('sort.label')}
        value={search.sort}
        onChange={(event) =>
          navigate(
            changeSearch(search, {
              sort: SORTS.find((sort) => sort === event.target.value) ?? search.sort,
            }),
          )
        }
        sx={(theme) => ({
          [theme.breakpoints.up('sm')]: { width: theme.spacing(37.5), flex: 'none' },
        })}
        slotProps={{ select: { native: true } }}
      >
        {SORTS.map((sort) => (
          <option key={sort} value={sort}>
            {t(`sort.options.${sort}`)}
          </option>
        ))}
      </TextField>
    </Box>
  );

  let body = null;
  if (view === null) {
    body = <SearchResultsSkeleton />;
  } else if (failure !== null) {
    body = (
      <InlineAlert
        severity="error"
        role="alert"
        title={t('error.title')}
        action={
          <Button variant="outlined" onClick={() => setAttempt((n) => n + 1)}>
            {t('error.retry')}
          </Button>
        }
      >
        {failure} {t('error.kept')}
      </InlineAlert>
    );
  } else if (data !== null && data.total === 0) {
    body = (
      <EmptyState
        icon={SearchOutlined}
        title={applied > 0 ? t('empty.title') : t('empty.noneTitle')}
        description={applied > 0 ? t('empty.description') : t('empty.noneDescription')}
        actions={
          applied > 0 ? (
            <Button variant="contained" onClick={clear}>
              {t('empty.clear')}
            </Button>
          ) : undefined
        }
      />
    );
  } else if (data !== null) {
    const from = (data.page - 1) * data.pageSize + 1;
    const to = Math.min(data.page * data.pageSize, data.total);
    const summary = t('range', { from, to, total: data.total });
    body = (
      <>
        <Box sx={resultsGridSx}>
          {data.items.map((auction) => (
            <AuctionCard
              key={auction.code}
              auction={auction}
              isFavorite={isFavorite(auction.code)}
              onToggleFavorite={() => toggleFavorite(auction)}
            />
          ))}
        </Box>
        {data.total > PAGE_SIZES[0] ? (
          <Pager
            numbered
            page={data.page}
            pageCount={pageCount(data.total, data.pageSize)}
            summary={summary}
            pageSizes={PAGE_SIZES}
            pageSize={search.pageSize}
            onChange={(next) => navigate(changeSearch(search, { page: next }), { toTop: true })}
            onPageSizeChange={(size) => navigate(changeSearch(search, { pageSize: size }))}
          />
        ) : (
          <Typography variant="caption" color="text.secondary">
            {summary}
          </Typography>
        )}
      </>
    );
  }

  return (
    <PageShell>
      <PageHeader title={t('title')} summary={t('subtitle')} />
      <Box
        sx={(theme) => ({
          display: 'grid',
          gap: 3,
          alignItems: 'start',
          gridTemplateColumns: 'minmax(0, 1fr)',
          [theme.breakpoints.up('md')]: {
            gridTemplateColumns: `${theme.spacing(37)} minmax(0, 1fr)`,
          },
        })}
      >
        {/* from md the panel is the grid's first column; below it, "Filtros" and "Salvar filtro" are one row */}
        <Box
          sx={(theme) => ({
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 1,
            [theme.breakpoints.up('md')]: { display: 'contents' },
          })}
        >
          <FilterPanel
            value={search}
            emptyValue={emptyFilters}
            onChange={apply}
            appliedCount={applied}
            resultCount={draftCount}
            onDraftChange={setDraft}
          >
            {(value, setValue, mode) => (
              <>
                <SavedFiltersPicker
                  // its open menu and selection are one account's (SC-02)
                  key={account}
                  value={value}
                  onPick={(filter) => {
                    setPickedFilter(filter);
                    setValue(searchFromFilterData(filter.filters, value));
                  }}
                />
                <SearchFilterFields
                  value={value}
                  onChange={setValue}
                  commitOn={mode.commitOn}
                  lookup={lookup}
                />
                {mode.commitOn === 'blur' ? saveButton() : null}
              </>
            )}
          </FilterPanel>
          {saveButton((theme) => ({ [theme.breakpoints.up('md')]: { display: 'none' } }))}
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          {header}
          {pickedFilter !== null && asksForPicked && data !== null ? (
            <AppliedSavedFilterNotice filter={pickedFilter} total={data.total} />
          ) : null}
          <AppliedFilterChips filters={chips} onClear={clear} />
          {body}
        </Box>
      </Box>
      <SaveFilterDialog
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        search={search}
        onSaved={(name, alertsOn) =>
          setToast(t(alertsOn ? 'saved.savedWithAlertsToast' : 'saved.savedToast', { name }))
        }
      />
      {/* keyed by account, so a closing toast does not keep the previous account's words */}
      <Toast key={account} message={toast} onClose={() => setToast(null)} />
      {accountPrompt}
    </PageShell>
  );
}

export default function SearchView(props: SearchViewProps) {
  // the saved filters of a signed-in account (nothing is loaded for a visitor)
  return (
    <SavedFiltersProvider>
      <SearchPage {...props} />
    </SavedFiltersProvider>
  );
}
