import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/backend';

// SPEC-008 BR-008-14: turns the alerts of one saved filter on or off. The body is passed through
// and the backend alone validates it (`{ enabled }`); it answers 429 TOO_MANY_REQUESTS past 10
// switches a minute for the account (SC-04), 400 VALIDATION_FAILED when the stored criteria are
// outside what the search accepts today, and the same 404 for another account's id (AR-14).
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return proxyToBackend(request, `/saved-filters/${encodeURIComponent(id)}/alerts`, {
    auth: true,
  });
}
