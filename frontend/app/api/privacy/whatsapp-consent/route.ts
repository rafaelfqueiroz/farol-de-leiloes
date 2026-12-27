import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/backend';

// SPEC-010 BR-010-27: the WhatsApp consent of the signed-in account, read and answered. No screen of
// this web app calls it while the WhatsApp channel does not exist. It stays so a page loaded before
// that change keeps working (its one-time dialog and its privacy page use it), and for SPEC-025.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/privacy/whatsapp-consent', { auth: true });
}

export async function POST(request: NextRequest) {
  return proxyToBackend(request, '/privacy/whatsapp-consent', { auth: true });
}
