import { NextRequest } from 'next/server';
import { pickQuery, proxyToBackend } from '@/lib/backend';

// SPEC-009 BR-009-13, BR-009-14: the admin's account search. The terms are personal data: they go
// to the API in the query it asks for and nowhere else; the label of a failure is the route alone
// (SC-15), and access logs are off (deploy/Caddyfile). The API logs the search and refuses a
// non-admin on its own (AR-51).
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/admin/accounts', {
    auth: true,
    query: pickQuery(request, ['q', 'page', 'pageSize']),
    label: 'api/admin/accounts',
  });
}
