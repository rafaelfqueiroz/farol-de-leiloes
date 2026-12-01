import { NextResponse, type NextRequest } from 'next/server';
import { backendUnavailable } from '@/lib/backend';
import { clientAddressHeaders } from '@/lib/forwarded-for';
import { fetchMaintenanceSnapshot } from '@/lib/maintenance-server';

// SPEC-003 BR-003-03: what an open page re-checks for the maintenance banner. Public (SC-07): the
// windows carry no account data. Of the browser's request only the validated X-Forwarded-For chain
// goes on (AR-02, SC-04): no cookie and no other header.
// Which window is in progress is decided by the server's clock, so the answer is never stored.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const snapshot = await fetchMaintenanceSnapshot(clientAddressHeaders(request));
  if (!snapshot) return backendUnavailable();
  return NextResponse.json(snapshot, { headers: { 'Cache-Control': 'no-store' } });
}
