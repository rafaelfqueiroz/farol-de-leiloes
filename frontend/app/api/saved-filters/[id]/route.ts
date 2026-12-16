import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/saved-filters/${id}`,
    'api/saved-filters/:id',
  );
}

// SPEC-007 BR-007-11: rename. The route validates the id (AR-14); the body is passed through and
// the backend alone validates it (`{ name }`, SAVED_FILTER_NAME_TAKEN, SAVED_FILTER_NOT_FOUND);
// the criteria never change.
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/saved-filters/${id}`,
    'api/saved-filters/:id',
  );
}
