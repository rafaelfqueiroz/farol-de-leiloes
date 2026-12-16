'use client';

import BookmarkBorderOutlined from '@mui/icons-material/BookmarkBorderOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useSavedFilters, type SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { useNewPropertiesEmailOff } from './notifications/use-new-properties-email-off';
import EmptyState from './patterns/EmptyState';
import ErrorState from './patterns/ErrorState';
import PageHeader from './patterns/PageHeader';
import ConfirmDialog from './patterns/ConfirmDialog';
import Toast from './patterns/Toast';
import RenameFilterDialog from './search/RenameFilterDialog';
import SavedFilterRow from './search/SavedFilterRow';
import { alertsAreOn } from './search/saved-filter-alerts';

function SavedFiltersContent() {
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
  // SPEC-008 frame choice 6A: read once for the list, and only when some filter has alerts on
  const emailNoticeOff = useNewPropertiesEmailOff(savedFilters.some(alertsAreOn));
  // DS-21: when a deleted row takes focus with it, the next row's heading (else the previous one's,
  // else the page's h1) gets it, once the list no longer holds the row
  const headings = useRef(new Map<string, HTMLHeadingElement>());
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusAfterDelete = useRef<string | 'title' | null>(null);
  // runs after every render: the render that follows a delete is the one without the row
  useEffect(() => {
    const wanted = focusAfterDelete.current;
    if (wanted === null) return;
    focusAfterDelete.current = null;
    (wanted === 'title' ? titleRef.current : headings.current.get(wanted))?.focus();
  });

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
      const at = savedFilters.findIndex((filter) => filter._id === deleting._id);
      const neighbour = savedFilters[at + 1] ?? savedFilters[at - 1];
      focusAfterDelete.current = neighbour?._id ?? 'title';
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
        <PageHeader title={t('title')} summary={t('emptySummary')} titleRef={titleRef} />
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
        titleRef={titleRef}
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
              headingRef={(element) => {
                if (element) headings.current.set(filter._id, element);
                else headings.current.delete(filter._id);
              }}
              emailNoticeOff={emailNoticeOff}
              onAlertsChanged={(changed, enabled) =>
                setToast(
                  t(enabled ? 'alerts.turnedOn' : 'alerts.turnedOff', { name: changed.name }),
                )
              }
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

/**
 * SPEC-007 BR-007-11 (owner decision P3-B, frames s9 to s16): "Filtros salvos", where a signed-in
 * person sees, renames and deletes the filters they saved. The search's picker only applies them.
 * The view owns the page's one h1 in every state (DS-15): loading, failed, empty and listed.
 */
export default function SavedFiltersView() {
  // SC-02: what the page holds (the confirmation, an open dialog, the e-mail preference) belongs to
  // one account. The key starts it clean when the account changes.
  const { accountKey } = useSavedFilters();
  return <SavedFiltersContent key={accountKey} />;
}
