import { NextRequest } from 'next/server';
import { notStored, proxyToBackend } from '@/lib/backend';

// SPEC-008 BR-008-12: the page's button: turns off the kind of e-mail the link came from.
// Public: no cookie is read or forwarded. SC-02: the page's own call, so the origin is checked.
export async function POST(request: NextRequest) {
  return notStored(await proxyToBackend(request, '/unsubscribe/confirm'));
}
