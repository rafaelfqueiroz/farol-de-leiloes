import { NextRequest } from 'next/server';
import { listQuery, proxyToBackend } from '@/lib/backend';

// SPEC-005 BR-005-09: the cities of the active auctions of a state. Public.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/auctions/options/cities', {
    query: listQuery(request, { single: ['state'] }),
  });
}
