import { NextRequest } from 'next/server';
import { pickQuery, proxyToBackend } from '@/lib/backend';

// SPEC-009 BR-009-12: the support queue, newest first (AR-35), optionally one status.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/admin/support-requests', {
    auth: true,
    query: pickQuery(request, ['status', 'page', 'pageSize']),
  });
}
