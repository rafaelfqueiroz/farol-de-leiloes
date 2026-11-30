import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/backend';

// SPEC-009 BR-009-03: the support team's address, public: a visitor and a person who cannot sign in
// need it. No cookie is read or forwarded.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/support/contact');
}
