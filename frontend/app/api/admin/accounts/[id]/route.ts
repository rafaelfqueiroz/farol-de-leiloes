import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// SPEC-009 BR-009-13: the record of one account (the API logs the view, BR-009-14).
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/admin/accounts/${id}`,
    'api/admin/accounts/:id',
  );
}
