'use client';

import PageShell from '@/app/components/patterns/PageShell';
import RemindersView from '@/app/components/RemindersView';

// SPEC-007 BR-007-17 (owner decision P1-B) and issue #251: the signed-in page of an account's
// reminders. Any signed-in account may use it, with no plan tier (AR-51, like favourites); the
// (authenticated) layout is the UX gate and the API enforces it. The reminders come from the
// RemindersProvider the root layout mounts (the shell's count reads the same), and the view owns
// the page's h1 (DS-15).
export default function RemindersPage() {
  return (
    <PageShell>
      <RemindersView />
    </PageShell>
  );
}
