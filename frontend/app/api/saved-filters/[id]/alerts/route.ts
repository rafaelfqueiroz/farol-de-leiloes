import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// SPEC-008 BR-008-14: turns the alerts of one saved filter on or off. The route validates the id
// (AR-14); the body is passed through and the backend alone validates it (`{ enabled }`). It
// answers 429 TOO_MANY_REQUESTS past 10 switches a minute for the account (SC-04) and 400
// VALIDATION_FAILED when the stored criteria are outside what the search accepts today.
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/saved-filters/${id}/alerts`,
    'api/saved-filters/:id/alerts PATCH',
  );
}
