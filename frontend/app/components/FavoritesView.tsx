'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Box, Button, Pagination, Skeleton, Typography } from '@mui/material';
import { visuallyHidden } from '@mui/utils';
import FavoriteBorderOutlined from '@mui/icons-material/FavoriteBorderOutlined';
import { useTranslations } from 'next-intl';
import { useFavorites } from '../contexts/FavoritesContext';
import type { AuctionRecord } from '@/lib/auction';
import { useAuth } from '../contexts/AuthContext';
import AuctionCard from './AuctionCard';
import MissingFavoriteCard from './MissingFavoriteCard';
import EmptyState from './patterns/EmptyState';
import ErrorState from './patterns/ErrorState';
import PageHeader from './patterns/PageHeader';
import Toast from './patterns/Toast';
import SearchResultsSkeleton from './search/SearchResultsSkeleton';
import { apiJson } from '@/lib/api-client';
import { useApiErrorMessage } from '@/lib/api-error';
import { formatCount } from '@/lib/numbers';
import { pageCount, type Paginated } from '@/lib/pagination';
import { reportClientError } from '@/lib/report-client-error';

// AR-35: the favourites list is paginated; this is how many cards one page shows.
const PAGE_SIZE = 20;

/** `GET /api/favorites?includeUnavailable=true` (SPEC-007 BR-007-05): one favourite of the list. */
interface FavoriteItem {
  code: string;
  /** The property is on sale now; false = withdrawn, or gone from the base (`auction` null). */
  active: boolean;
  addedAt: string | null;
  auction: AuctionRecord | null;
}

/** What "Desfazer" puts back, and where (the index in the page's items). */
interface Removal {
  item: FavoriteItem;
  index: number;
}

const codesKey = (codes: readonly string[]) => codes.join('\n');

const cardGridSx = (theme: { spacing: (n: number) => string }) => ({
  display: 'grid',
  gap: 2,
  gridTemplateColumns: `repeat(auto-fill, minmax(${theme.spacing(44)}, 1fr))`,
});

export default function FavoritesView() {
  const t = useTranslations('favorites');
  const tLoadFailed = useTranslations('loadFailed.favorites');
  const { favoriteCodes, loading: favoritesLoading, removeFavorite, addFavorite } = useFavorites();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const router = useRouter();
  const apiErrorMessage = useApiErrorMessage();
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Paginated<FavoriteItem> | null>(null);
  const [error, setError] = useState<string | null>(null);
  // bumped by the error state's retry, which loads the list again
  const [attempt, setAttempt] = useState(0);
  // BR-007-03: the last removal, which the toast offers to undo
  const [removal, setRemoval] = useState<Removal | null>(null);
  // DS-21: each removal gets its own toast, so its 12 s start with it (a Snackbar keeps the timer
  // it had while it stays open); the key outlives the removal so a closing toast keeps its exit
  const [toastKey, setToastKey] = useState(0);
  // The codes lists this page itself is about to cause in the context (a removal or its undo, in
  // order): the list already shows each change, and a reload would move an undone card to the top of
  // its group (the server gives it a new date), so the reload each change would cause is skipped.
  const ownChanges = useRef<string[][]>([]);
  // AR-35: only a load that started takes a number; a response is used only if it is still the latest
  const loadSeq = useRef(0);
  const expectCodes = (change: (codes: string[]) => string[]) => {
    ownChanges.current.push(change(ownChanges.current.at(-1) ?? favoriteCodes));
  };

  // The cards come from the paginated list; the codes the context holds say when it is stale (a
  // favourite added or removed anywhere else), so the page loads again when they change.
  useEffect(() => {
    if (authLoading || !isAuthenticated || favoritesLoading) return;
    const key = codesKey(favoriteCodes);
    const own = ownChanges.current.findIndex((codes) => codesKey(codes) === key);
    if (own >= 0) {
      // the page's own change arrived: nothing to load, and a load on its way stays
      ownChanges.current.splice(0, own + 1);
      return;
    }
    // a change from elsewhere: whatever this page expected no longer holds
    ownChanges.current = [];
    const seq = ++loadSeq.current;
    const load = async () => {
      try {
        // BR-007-05, DL-007-09: the whole list, active first, then the ones that are gone
        const body = await apiJson<Paginated<FavoriteItem>>(
          `/api/favorites?page=${page}&pageSize=${PAGE_SIZE}&includeUnavailable=true`,
        );
        if (seq !== loadSeq.current) return;
        if (body.items.length === 0 && page > 1) {
          // the last favourite of the last page was removed: step back
          setPage(pageCount(body.total, PAGE_SIZE));
          return;
        }
        setError(null);
        setResult(body);
      } catch (err: unknown) {
        if (seq !== loadSeq.current) return;
        reportClientError(err, { where: 'FavoritesView.load' });
        setError(apiErrorMessage(err));
      }
    };
    void load();
  }, [
    authLoading,
    isAuthenticated,
    favoritesLoading,
    favoriteCodes,
    page,
    attempt,
    apiErrorMessage,
  ]);

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push('/login');
    }
  }, [isAuthenticated, authLoading, router]);

  // Show nothing while checking authentication
  if (authLoading || !isAuthenticated) {
    return null;
  }

  // DS-15: the view owns the page's h1 in every state, so the page has one h1 while the list loads
  // and when it fails
  if (error) {
    return (
      <>
        <PageHeader title={t('title')} />
        <ErrorState
          title={tLoadFailed('title')}
          message={error}
          onRetry={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        />
      </>
    );
  }

  // DS-19: the first page has not arrived yet; the h1 is for screen readers, the bars hold its place
  if (!result) {
    return (
      <>
        <Typography variant="h1" component="h1" sx={visuallyHidden}>
          {t('title')}
        </Typography>
        <Box aria-hidden sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Skeleton variant="rounded" height={36} width={260} />
          <Skeleton variant="rounded" height={20} width={380} sx={{ maxWidth: '100%' }} />
        </Box>
        <SearchResultsSkeleton label={t('loading')} />
      </>
    );
  }

  const { items, total } = result;

  // BR-007-03: removes at once; the card comes back only if the API refused
  const remove = async (item: FavoriteItem) => {
    const index = items.findIndex((candidate) => candidate.code === item.code);
    if (index < 0) return;
    expectCodes((codes) => codes.filter((code) => code !== item.code));
    setResult((previous) =>
      previous
        ? {
            ...previous,
            items: previous.items.filter((candidate) => candidate.code !== item.code),
            total: previous.total - 1,
          }
        : previous,
    );
    const removed = await removeFavorite(item.code);
    if (!removed) {
      ownChanges.current = [];
      putBack(item, index);
      return;
    }
    if (items.length === 1 && page > 1) {
      // the page is empty now: load the one before it
      ownChanges.current = [];
      setRemoval(null);
      setAttempt((n) => n + 1);
      return;
    }
    setToastKey((key) => key + 1);
    setRemoval({ item, index });
  };

  // an item goes back at its index; nothing happens if the list already holds it
  const putBack = (item: FavoriteItem, index: number) =>
    setResult((previous) => {
      if (!previous || previous.items.some((candidate) => candidate.code === item.code)) {
        return previous;
      }
      const next = [...previous.items];
      next.splice(Math.min(index, next.length), 0, item);
      return { ...previous, items: next, total: previous.total + 1 };
    });

  // BR-007-04: POST is idempotent; the card returns to where it was in this view
  const undo = async () => {
    const last = removal;
    setRemoval(null);
    if (!last) return;
    expectCodes((codes) => (codes.includes(last.item.code) ? codes : [...codes, last.item.code]));
    const added = await addFavorite(last.item.code);
    if (!added) {
      ownChanges.current = [];
      return;
    }
    putBack(last.item, last.index);
  };

  const toast = (
    <Toast
      key={toastKey}
      message={removal ? t('removed') : null}
      // BR-007-04: a property gone from the base cannot be favourited again, so the toast only confirms
      action={
        removal && removal.item.auction !== null
          ? { label: t('undo'), onClick: () => void undo() }
          : undefined
      }
      onClose={() => setRemoval(null)}
    />
  );

  if (total === 0) {
    return (
      <>
        <PageHeader title={t('title')} summary={t('emptySummary')} />
        <EmptyState
          icon={FavoriteBorderOutlined}
          title={t('emptyTitle')}
          description={t('emptyHint')}
          actions={
            <Button component={Link} href="/search" variant="outlined">
              {t('emptyAction')}
            </Button>
          }
        />
        {toast}
      </>
    );
  }

  const renderItem = (item: FavoriteItem) =>
    item.auction === null ? (
      <MissingFavoriteCard key={item.code} code={item.code} onRemove={() => void remove(item)} />
    ) : (
      <AuctionCard
        key={item.code}
        auction={item.auction}
        isFavorite={true}
        withdrawn={!item.active}
        onToggleFavorite={() => void remove(item)}
      />
    );

  // The server orders the whole list, active first, so a page holds the end of the active group,
  // the start of the unavailable one, or both.
  const available = items.filter((item) => item.active);
  const unavailable = items.filter((item) => !item.active);

  return (
    <>
      <PageHeader
        title={t('title')}
        summary={t('summary', { count: total, formatted: formatCount(total) })}
      />

      {available.length > 0 && (
        <Box component="section" sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {/* only for the outline: the cards are h3, so they need an h2 above them (DS-15) */}
          <Typography variant="h4" component="h2" sx={visuallyHidden}>
            {t('availableGroup')}
          </Typography>
          <Box sx={cardGridSx}>{available.map(renderItem)}</Box>
        </Box>
      )}

      {unavailable.length > 0 && (
        <Box component="section" sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Typography
            variant="h4"
            component="h2"
            sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
          >
            {t('unavailableGroup')}
          </Typography>
          <Box sx={cardGridSx}>{unavailable.map(renderItem)}</Box>
        </Box>
      )}

      {total > PAGE_SIZE && (
        <Box sx={{ display: 'flex', justifyContent: 'center' }}>
          <Pagination
            count={pageCount(total, PAGE_SIZE)}
            page={page}
            onChange={(_, newPage) => {
              setRemoval(null);
              setPage(newPage);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            color="primary"
            size="large"
          />
        </Box>
      )}

      {toast}
    </>
  );
}
