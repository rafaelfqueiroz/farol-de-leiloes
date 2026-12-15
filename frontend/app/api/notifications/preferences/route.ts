import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/backend';

// SPEC-008 BR-008-02: the notification preferences of the signed-in account, read and changed.
// SC-15: the body is never read, logged or reported here; it goes where it is going as is.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/notifications/preferences', { auth: true });
}

export async function PUT(request: NextRequest) {
  return proxyToBackend(request, '/notifications/preferences', { auth: true });
}
