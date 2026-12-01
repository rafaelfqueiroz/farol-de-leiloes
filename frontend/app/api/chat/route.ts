import { NextRequest } from 'next/server';
import {
  backendFetch,
  backendUnavailable,
  forwardBackendResponse,
  notStored,
  refuseForeignOrigin,
  unauthenticated,
} from '@/lib/backend';
import { clientAddressHeaders } from '@/lib/forwarded-for';
import type { AuctionQueryParams } from '@/lib/constants';
import { reportClientError } from '@/lib/report-client-error';
import { sessionTokenOf } from '@/lib/session-cookie';

// A signed-in route: every answer, whatever its status, carries `Cache-Control: no-store`
// (lib/backend.ts, SC-02, SC-15).
export async function POST(request: NextRequest) {
  return notStored(await extractAndSearch(request));
}

async function extractAndSearch(request: NextRequest) {
  // SC-02: a state-changing request needs a same-site Origin, or a foreign page could make a
  // subscriber's browser spend their AI extraction quota.
  const refused = refuseForeignOrigin(request);
  if (refused) return refused;

  // #220, D-64: the extraction is a paid model call, for members of an office with the advisor plan.
  // No session cookie: 401 here without calling the backend; the backend alone checks the plan (403)
  // and the account's limit (429), and its answer passes through untouched (AR-38).
  const token = sessionTokenOf(request);
  if (!token) return unauthenticated();

  const body = await request.text();

  try {
    // Step 1: extract query parameters with the backend's AI service. The raw body goes through,
    // so the backend alone validates `message` and answers with its own code (AR-38).
    const extractResponse = await backendFetch('/ai/extract-params', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...clientAddressHeaders(request),
      },
      body,
    });
    if (!extractResponse.ok) return forwardBackendResponse(extractResponse);

    const params: AuctionQueryParams = await extractResponse.json();

    // Step 2: query auctions with the extracted parameters.
    const queryParams = new URLSearchParams();
    if (params.state) queryParams.set('state', params.state);
    if (params.city) queryParams.set('city', params.city);
    if (params.neighborhood) queryParams.set('neighborhood', params.neighborhood);
    if (params.modality) queryParams.set('modality', params.modality);
    if (params.minPrice) queryParams.set('minPrice', params.minPrice);
    if (params.maxPrice) queryParams.set('maxPrice', params.maxPrice);
    // AR-35: the AI service answers with the same page/pageSize the list endpoint takes
    if (params.page) queryParams.set('page', params.page.toString());
    if (params.pageSize) queryParams.set('pageSize', params.pageSize.toString());

    return forwardBackendResponse(
      await backendFetch(`/auctions?${queryParams}`, { headers: clientAddressHeaders(request) }),
    );
  } catch (error: unknown) {
    reportClientError(error, { where: 'api/chat POST' });
    return backendUnavailable();
  }
}
