import { NextRequest } from 'next/server';
import { listQuery, proxyToBackend } from '@/lib/backend';

// SPEC-005: the neighborhoods of a state and any of several cities (repeated `city`). Public.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/auctions/neighborhoods', {
    query: listQuery(request, { single: ['state'], list: ['city'] }),
  });
}
