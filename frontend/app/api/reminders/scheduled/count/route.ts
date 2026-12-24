import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/backend';

// SPEC-008 (frame F4a): how many reminders turning the reminder e-mails off would cancel.
export async function GET(request: NextRequest) {
  return proxyToBackend(request, '/reminders/scheduled/count', { auth: true });
}
