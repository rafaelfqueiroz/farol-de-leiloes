import { NextRequest } from 'next/server';
import { listQuery, proxyToBackend } from '@/lib/backend';

// SPEC-005: the property types of the active auctions, optionally of a state and cities. Public.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/auctions/options/property-types', {
    query: listQuery(request, { single: ['state'], list: ['city'] }),
  });
}
