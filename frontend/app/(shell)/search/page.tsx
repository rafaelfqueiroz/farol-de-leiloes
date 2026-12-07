import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import SearchLoading from '@/app/components/search/SearchLoading';
import SearchView from '@/app/components/search/SearchView';
import { fetchLastUpdatedAt, LAST_UPDATE_TIMEOUT_MS } from '@/lib/last-update-server';

// SPEC-005 BR-005-01: the search is PUBLIC, in the `(shell)` group: a visitor gets the guest top bar,
// a signed-in account the full shell. The one switch is this folder (DESIGN.md §6, like /plans).
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('search.meta');
  return { title: t('title'), description: t('description') };
}

// The results load in the browser, through /api/search (the per-address limit of SC-04 counts the
// person, not this server), so the page is the shell, the filters and a skeleton at first paint.
export default async function Page() {
  const updatedAt = await fetchLastUpdatedAt('search page last-update', {
    timeoutMs: LAST_UPDATE_TIMEOUT_MS,
  });
  return (
    <Suspense fallback={<SearchLoading />}>
      <SearchView updatedAt={updatedAt} />
    </Suspense>
  );
}
