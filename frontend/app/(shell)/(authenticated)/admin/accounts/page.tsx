'use client';

import AccountSearchPage from '@/app/components/admin/AccountSearchPage';
import RequireAdmin from '@/app/components/RequireAdmin';

// SPEC-009 BR-009-13: admin only (the API refuses anyone else; this only decides what to show).
export default function Page() {
  return (
    <RequireAdmin>
      <AccountSearchPage />
    </RequireAdmin>
  );
}
