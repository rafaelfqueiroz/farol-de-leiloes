import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/backend';

// SPEC-005 BR-005-28, SC-25: a 60-second link to the platform's copy of the matrícula, for any
// signed-in account. `auth: true` answers 401 without calling the backend when there is no
// session cookie, forwards the Bearer token built from it, and marks every answer no-store: the
// link names people and is never cached.
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return proxyToBackend(request, `/auctions/${encodeURIComponent(code)}/matricula-link`, {
    auth: true,
    label: 'api/auctions/:code/matricula-link',
  });
}
