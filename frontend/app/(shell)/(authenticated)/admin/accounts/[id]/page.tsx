'use client';

import { useParams } from 'next/navigation';
import AccountRecordPage from '@/app/components/admin/AccountRecordPage';
import RequireAdmin from '@/app/components/RequireAdmin';

// SPEC-009 BR-009-13: the record of one account, admin only. The id is in the address; nothing
// about the person is (SC-15).
export default function Page() {
  const { id } = useParams<{ id: string }>();
  return (
    <RequireAdmin>
      <AccountRecordPage key={id} id={id} />
    </RequireAdmin>
  );
}
