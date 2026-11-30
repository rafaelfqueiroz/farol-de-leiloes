import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// SPEC-009 BR-009-12: close a request, which ends any data access tied to it.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/admin/support-requests/${id}/close`,
    'api/admin/support-requests/:id/close',
  );
}
