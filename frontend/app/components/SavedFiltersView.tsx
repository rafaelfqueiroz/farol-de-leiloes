'use client';

import BookmarkBorderOutlined from '@mui/icons-material/BookmarkBorderOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSavedFilters, type SavedFilter } from '@/app/contexts/SavedFiltersContext';
import EmptyState from './patterns/EmptyState';
import ErrorState from './patterns/ErrorState';
import PageHeader from './patterns/PageHeader';
import ConfirmDialog from './patterns/ConfirmDialog';
import Toast from './patterns/Toast';
import RenameFilterDialog from './search/RenameFilterDialog';
import SavedFilterRow from './search/SavedFilterRow';

/**
 * SPEC-007 BR-007-11 (owner decision P3-B, frames s9 to s16): "Filtros salvos", where a signed-in
 * person sees, renames and deletes the filters they saved. The search's picker only applies them.
 * The view owns the page's one h1 in every state (DS-15): loading, failed, empty and listed.
 */
export default function SavedFiltersView() {
  const t = useTranslations('savedFilters');
  const tLoadFailed = useTranslations('loadFailed.savedFilters');
  const {
    savedFilters,
    loading,
    loadFailed,
    isAuthenticated,
    limit,
    deleteFilter,
    refreshFilters,
  } = useSavedFilters();
  const [renaming, setRenaming] = useState<SavedFilter | null>(null);
  const [deleting, setDeleting] = useState<SavedFilter | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // SC-02: the (authenticated) layout is the guard; nothing is listed for a signed-out session
  if (!isAuthenticated) return null;

  if (loadFailed) {
    return (
      <>
        <PageHeader title={t('title')} />
        <ErrorState
          title={tLoadFailed('title')}
          message={tLoadFailed('message')}
          onRetry={() => void refreshFilters()}
        />
      </>
    );
  }

  // DS-19: the h1 is for screen readers while the rows' places are held by skeletons
  if (loading) {
    return (
      <>
        <Typography variant="h1" component="h1" sx={visuallyHidden}>
          {t('title')}
        </Typography>
        <Box aria-hidden sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Skeleton variant="rounded" height={36} width={220} />
          <Skeleton variant="rounded" height={20} width={160} />
        </Box>
        <Box
          role="status"
          aria-busy="true"
          aria-label={t('loading')}
          sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
        >
          {[1, 2, 3].map((n) => (
            <Skeleton key={n} variant="rounded" height={96} />
          ))}
        </Box>
      </>
    );
  }

  const remove = async () => {
    if (deleting === null) return;
    setBusy(true);
    setFailure(null);
    const done = await deleteFilter(deleting._id);
    setBusy(false);
    if (done) {
      setToast(t('deleted', { name: deleting.name }));
      setDeleting(null);
    } else {
      setFailure(t('deleteDialog.failed'));
    }
  };

  const dialogs = (
    <>
      {renaming === null ? null : (
        <RenameFilterDialog filter={renaming} onClose={() => setRenaming(null)} />
      )}
      {deleting === null ? null : (
        <ConfirmDialog
          open
          title={t('deleteDialog.title', { name: deleting.name })}
          description={t('deleteDialog.description')}
          confirmLabel={t('deleteDialog.confirm')}
          busy={busy}
          busyLabel={t('deleteDialog.deleting')}
          error={failure}
          onConfirm={() => void remove()}
          onClose={() => setDeleting(null)}
        />
      )}
      <Toast message={toast} onClose={() => setToast(null)} />
    </>
  );

  if (savedFilters.length === 0) {
    return (
      <>
        <PageHeader title={t('title')} summary={t('emptySummary')} />
        <EmptyState
          icon={BookmarkBorderOutlined}
          title={t('emptyTitle')}
          description={t('emptyHint')}
          actions={
            <Button component={Link} href="/search" variant="outlined">
              {t('emptyAction')}
            </Button>
          }
        />
        {dialogs}
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t('title')}
        summary={
          limit === null
            ? t('summary', { count: savedFilters.length })
            : t('summaryWithLimit', { count: savedFilters.length, limit })
        }
      />
      <Box
        component="ul"
        aria-label={t('list')}
        sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 2 }}
      >
        {savedFilters.map((filter) => (
          <li key={filter._id}>
            <SavedFilterRow
              filter={filter}
              onRename={setRenaming}
              onDelete={(target) => {
                setFailure(null);
                setDeleting(target);
              }}
            />
          </li>
        ))}
      </Box>
      {dialogs}
    </>
  );
}
