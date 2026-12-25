import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// SPEC-009 BR-009-22: close and erase a deactivated account when its holder asked.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/admin/accounts/${id}/close`,
    'api/admin/accounts/:id/close',
  );
}
