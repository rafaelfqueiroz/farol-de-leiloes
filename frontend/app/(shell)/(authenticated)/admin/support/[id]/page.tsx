'use client';

import { useParams } from 'next/navigation';
import SupportRequestPage from '@/app/components/admin/SupportRequestPage';
import RequireAdmin from '@/app/components/RequireAdmin';

// SPEC-009 BR-009-12: one support request, admin only. Only its id is in the address (SC-15).
export default function Page() {
  const { id } = useParams<{ id: string }>();
  return (
    <RequireAdmin>
      <SupportRequestPage key={id} id={id} />
    </RequireAdmin>
  );
}
