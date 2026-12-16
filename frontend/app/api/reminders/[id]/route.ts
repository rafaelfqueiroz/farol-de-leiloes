import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// SPEC-007 BR-007-20: delete a reminder, or change its lead time. The route validates the id
// (AR-14); the body is passed through and the backend alone validates it.
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(request, context, (id) => `/reminders/${id}`, 'api/reminders/:id');
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(request, context, (id) => `/reminders/${id}`, 'api/reminders/:id');
}
