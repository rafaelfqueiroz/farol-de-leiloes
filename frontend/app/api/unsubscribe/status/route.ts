import { NextRequest } from 'next/server';
import { notStored, proxyToBackend } from '@/lib/backend';

// SPEC-008 BR-008-12: what the link would turn off, and whether it already is. Changes nothing.
// Public: no cookie is read or forwarded. SC-02: the page's own call, so the origin is checked.
export async function POST(request: NextRequest) {
  return notStored(await proxyToBackend(request, '/unsubscribe/status'));
}
