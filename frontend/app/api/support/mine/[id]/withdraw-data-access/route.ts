import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// SPEC-009 BR-009-08: the requester withdraws the permission for the support team to view their data.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/support/mine/${id}/withdraw-data-access`,
    'api/support/mine/:id/withdraw-data-access',
  );
}
