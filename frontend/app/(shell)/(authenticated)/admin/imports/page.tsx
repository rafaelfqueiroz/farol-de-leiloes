'use client';

import ImportRunsPage from '@/app/components/admin/ImportRunsPage';
import RequireAdmin from '@/app/components/RequireAdmin';

// SPEC-004 BR-004-28: admin only (the API refuses anyone else; this only decides what to show).
export default function Page() {
  return (
    <RequireAdmin>
      <ImportRunsPage />
    </RequireAdmin>
  );
}
