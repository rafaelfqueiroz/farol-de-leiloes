import { NextRequest } from 'next/server';
import { pageQuery, proxyToBackend } from '@/lib/backend';

// SPEC-009 BR-009-09: the signed-in account's own support requests, newest first (AR-35).
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/support/mine', { auth: true, query: pageQuery(request) });
}
