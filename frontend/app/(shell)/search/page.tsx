import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import SearchLoading from '@/app/components/search/SearchLoading';
import SearchView from '@/app/components/search/SearchView';
import { backendFetch } from '@/lib/backend';
import { reportClientError } from '@/lib/report-client-error';

// SPEC-005 BR-005-01: the search is PUBLIC, in the `(shell)` group: a visitor gets the guest top bar,
// a signed-in account the full shell. The one switch is this folder (DESIGN.md §6, like /plans).
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('search.meta');
  return { title: t('title'), description: t('description') };
}

/**
 * SPEC-004 BR-004-24: when the last daily update finished, an ISO instant, or null before the first
 * one or when the API cannot be reached (the line is left out, the search still works). The route is
 * not throttled (SC-04), so no caller address is forwarded.
 */
async function fetchUpdatedAt(): Promise<string | null> {
  try {
    const response = await backendFetch('/auctions/last-update', { next: { revalidate: 300 } });
    if (!response.ok) return null;
    const body = (await response.json()) as { finishedAt?: unknown };
    return typeof body.finishedAt === 'string' ? body.finishedAt : null;
  } catch (error: unknown) {
    reportClientError(error, { where: 'search page last-update' });
    return null;
  }
}

// The results load in the browser, through /api/search (the per-address limit of SC-04 counts the
// person, not this server), so the page is the shell, the filters and a skeleton at first paint.
export default async function Page() {
  const updatedAt = await fetchUpdatedAt();
  return (
    <Suspense fallback={<SearchLoading />}>
      <SearchView updatedAt={updatedAt} />
    </Suspense>
  );
}
