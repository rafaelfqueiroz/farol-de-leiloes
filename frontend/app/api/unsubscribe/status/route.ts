import { NextRequest } from 'next/server';
import { notStored, proxyToBackend } from '@/lib/backend';

// SPEC-008 BR-008-37: what the link would turn off, whether it already is, and whether this link can
// still undo that. Changes nothing.
// Public: no cookie is read or forwarded. SC-02: the page's own call, so the origin is checked.
export async function POST(request: NextRequest) {
  return notStored(await proxyToBackend(request, '/unsubscribe/status'));
}
