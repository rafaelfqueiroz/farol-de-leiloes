'use client';

import SupportQueuePage from '@/app/components/admin/SupportQueuePage';
import RequireAdmin from '@/app/components/RequireAdmin';

// SPEC-009 BR-009-12: admin only (the API refuses anyone else; this only decides what to show).
export default function Page() {
  return (
    <RequireAdmin>
      <SupportQueuePage />
    </RequireAdmin>
  );
}
