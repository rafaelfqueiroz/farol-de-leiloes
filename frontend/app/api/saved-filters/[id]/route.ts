import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/backend';

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return proxyToBackend(request, `/saved-filters/${encodeURIComponent(id)}`, { auth: true });
}

// SPEC-007 BR-007-11: rename. The body is passed through and the backend alone validates it
// (`{ name }`, SAVED_FILTER_NAME_TAKEN, SAVED_FILTER_NOT_FOUND); the criteria never change.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return proxyToBackend(request, `/saved-filters/${encodeURIComponent(id)}`, { auth: true });
}
