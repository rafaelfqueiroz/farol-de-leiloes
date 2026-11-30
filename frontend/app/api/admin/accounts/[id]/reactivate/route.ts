import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// SPEC-009 BR-009-15, BR-009-17: reactivate an account.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/admin/accounts/${id}/reactivate`,
    'api/admin/accounts/:id/reactivate',
  );
}
