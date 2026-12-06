'use client';

import PageShell from '@/app/components/patterns/PageShell';
import SavedFiltersView from '@/app/components/SavedFiltersView';
import { SavedFiltersProvider } from '@/app/contexts/SavedFiltersContext';

// SPEC-007 BR-007-11 (owner decision P3-B): the signed-in page where saved filters are renamed and
// deleted. Any signed-in account may use it, with no plan tier (AR-51, like favourites); the
// (authenticated) layout is the UX gate and the API enforces it. The filters come from this page's
// own provider (the search keeps its own), and the view owns the page's h1 (DS-15).
export default function SavedFiltersPage() {
  return (
    <SavedFiltersProvider>
      <PageShell>
        <SavedFiltersView />
      </PageShell>
    </SavedFiltersProvider>
  );
}
