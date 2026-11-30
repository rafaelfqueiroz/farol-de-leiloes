import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// SPEC-009 BR-009-08, SPEC-002 BR-002-24: open this admin's access to the requester's data.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/admin/support-requests/${id}/grant`,
    'api/admin/support-requests/:id/grant',
  );
}
