'use client';

import FavoritesView from '@/app/components/FavoritesView';
import PageShell from '@/app/components/patterns/PageShell';

// SPEC-005 (#5): favourites have their own signed-in page. Any signed-in account may use them, with
// no plan tier (AR-51, #222); the (authenticated) layout is the UX gate and the API enforces it.
// The favourites come from the root FavoritesProvider, shared with the AppShell's count, and the
// view owns the page's h1 (DS-15).
export default function FavoritesPage() {
  return (
    <PageShell>
      <FavoritesView />
    </PageShell>
  );
}
