import { NextRequest } from 'next/server';
import { pageQuery, proxyToBackend } from '@/lib/backend';

/**
 * AR-35: the list is paginated. SPEC-007 BR-007-05, DL-007-09: the API answers the whole list, the
 * unavailable favourites too. `includeUnavailable` asked for it during the AR-28 expand and is a
 * deprecated no-op since the contract (still accepted, so a frontend of either release works);
 * SC-10: only `true` or `false` is forwarded.
 */
function favoritesQuery(request: NextRequest): string {
  const params = new URLSearchParams(pageQuery(request));
  const flag = request.nextUrl.searchParams.get('includeUnavailable');
  if (flag === 'true' || flag === 'false') params.set('includeUnavailable', flag);
  return params.toString();
}

export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/favorites', { auth: true, query: favoritesQuery(request) });
}

export async function POST(request: NextRequest) {
  return proxyToBackend(request, '/favorites', { auth: true });
}
