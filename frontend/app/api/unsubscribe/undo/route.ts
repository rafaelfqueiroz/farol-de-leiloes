import { NextRequest } from 'next/server';
import { notStored, proxyToBackend } from '@/lib/backend';

// SPEC-008 BR-008-12: gives back what this link turned off.
// Public: no cookie is read or forwarded. SC-02: the page's own call, so the origin is checked.
export async function POST(request: NextRequest) {
  return notStored(await proxyToBackend(request, '/unsubscribe/undo'));
}
