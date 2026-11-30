import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// SPEC-009 BR-009-10, BR-009-12: one support request, with who sent it.
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/admin/support-requests/${id}`,
    'api/admin/support-requests/:id',
  );
}
