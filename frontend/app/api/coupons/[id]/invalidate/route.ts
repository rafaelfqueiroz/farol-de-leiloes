import { NextRequest } from 'next/server';
import { proxyRecordToBackend } from '@/lib/backend';

// Deactivate a coupon (the backend lets admins only). The route validates the id (AR-14).
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return proxyRecordToBackend(
    request,
    context,
    (id) => `/coupons/${id}/invalidate`,
    'api/coupons/:id/invalidate',
  );
}
