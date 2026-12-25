'use client';

// SPEC-008 BR-008-06 (frame F4a): what the notification preferences need of the reminders: how many
// are scheduled, asked when the switch is pressed, and the list read again after they are cancelled.
// The reminders' own side of it, so the preferences never call /api/reminders themselves.
import { z } from 'zod/mini';
import { useReminders } from '@/app/contexts/RemindersContext';
import { apiJson } from '@/lib/api-client';

const countSchema = z.object({ count: z.int().check(z.nonnegative()) });

/** How many scheduled reminders the account has; an answer without the number is an error. */
async function countScheduled(): Promise<number> {
  const parsed = countSchema.safeParse(await apiJson<unknown>('/api/reminders/scheduled/count'));
  if (!parsed.success) throw new Error('the reminder count answer has an unexpected shape');
  return parsed.data.count;
}

export function useScheduledReminders() {
  const { refreshReminders } = useReminders();
  return { countScheduled, reload: refreshReminders };
}
