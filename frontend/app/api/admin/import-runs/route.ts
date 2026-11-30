import { NextRequest } from 'next/server';
import { pageQuery, proxyToBackend } from '@/lib/backend';

// SPEC-004 BR-004-28: the Import Runs, newest first, paginated (AR-35). Read-only.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/admin/import-runs', { auth: true, query: pageQuery(request) });
}
