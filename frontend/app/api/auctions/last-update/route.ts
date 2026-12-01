import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/backend';

// SPEC-004 BR-004-24: when the last daily update finished. Public. A static segment, so it wins
// over `[code]` instead of being read as a property number.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/auctions/last-update');
}
