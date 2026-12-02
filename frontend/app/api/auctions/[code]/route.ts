import { NextRequest, NextResponse } from 'next/server';
import { isAuctionCode } from '@/lib/auction';
import { proxyToBackend } from '@/lib/backend';

// SC-10: the code fills its own backend path segment only, so a value that is not a property
// number (`..`, a slash) is the NOT_FOUND the backend gives an unknown one, answered without
// calling it.
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!isAuctionCode(code)) {
    return NextResponse.json({ code: 'AUCTION_NOT_FOUND', context: {} }, { status: 404 });
  }
  return proxyToBackend(request, `/auctions/${code}`);
}
