// SPEC-008 BR-008-12: the three calls of the unsubscribe page, their answers checked where they
// enter it (AR-36). SC-15: the token goes in the body only, and is never logged or reported.
// zod/mini keeps the full zod build out of the page (SPEC-003 BR-003-06, #145).
import { z } from 'zod/mini';
import { readApiError } from '@/lib/api-error';

const kind = z.enum(['digest', 'reminder']);
export type UnsubscribeKind = z.infer<typeof kind>;

const state = z.object({ kind, off: z.boolean() });
const status = z.object({ kind, off: z.boolean(), undoable: z.boolean() });
const confirmed = z.object({ kind, undoable: z.boolean() });

async function post<T>(
  action: 'status' | 'confirm' | 'undo',
  token: string,
  schema: z.ZodMiniType<T>,
): Promise<T> {
  const response = await fetch(`/api/unsubscribe/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) throw await readApiError(response);
  const answer = schema.safeParse(await response.json().catch(() => null));
  if (!answer.success) throw new Error('the unsubscribe answer has an unexpected shape');
  return answer.data;
}

export const readState = (token: string) => post('status', token, status);
export const confirmUnsubscribe = (token: string) => post('confirm', token, confirmed);
export const undoUnsubscribe = (token: string) => post('undo', token, state);
