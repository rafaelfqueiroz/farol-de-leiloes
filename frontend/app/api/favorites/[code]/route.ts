import { NextRequest } from 'next/server';
import { proxyCodeToBackend } from '@/lib/backend';

// SPEC-007 BR-007-03: remove a favorite. The route validates the code (AR-14).
export async function DELETE(request: NextRequest, context: { params: Promise<{ code: string }> }) {
  return proxyCodeToBackend(
    request,
    context,
    (code) => `/favorites/${code}`,
    'api/favorites/:code',
  );
}
