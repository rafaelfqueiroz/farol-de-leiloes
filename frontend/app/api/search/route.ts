import { NextRequest } from 'next/server';
import { listQuery, proxyToBackend } from '@/lib/backend';

// SPEC-005 BR-005-01: the search is public and the same for everyone. Only the known filters reach
// the backend (lists as repeated keys); everything else on the URL is dropped here. A public
// route: proxyToBackend sends no Authorization, whatever cookie the browser holds.
const SINGLE = [
  'state',
  'occupancy',
  'minPrice',
  'maxPrice',
  'minDiscount',
  'sort',
  'page',
  'pageSize',
] as const;
const LIST = ['city', 'neighborhood', 'propertyType', 'modality', 'paymentMethods'] as const;

export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/auctions', {
    query: listQuery(request, { single: SINGLE, list: LIST }),
  });
}
