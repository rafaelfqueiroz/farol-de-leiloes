import { NextRequest, NextResponse } from 'next/server';
import { isAuctionCode } from '@/lib/auction';
import { notStored, proxyToBackend } from '@/lib/backend';

// SPEC-005 BR-005-28, SC-25: a 60-second link to the platform's copy of the matrícula. The BFF
// grants nothing: the backend decides who may open it (D-65, BR-005-28: any signed-in account
// with a confirmed e-mail; admin-only until backend PR #223 merges). `auth: true` answers 401
// without calling the backend when there is no session cookie, forwards the Bearer token built
// from it, and marks every answer no-store: the link names people and is never cached. SC-10: the
// code fills its own backend path segment only; anything else is a 404 without calling the backend.
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!isAuctionCode(code)) {
    return notStored(
      NextResponse.json({ code: 'AUCTION_NOT_FOUND', context: {} }, { status: 404 }),
    );
  }
  return proxyToBackend(request, `/auctions/${code}/matricula-link`, {
    auth: true,
    label: 'api/auctions/:code/matricula-link',
  });
}
