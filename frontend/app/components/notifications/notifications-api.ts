// SPEC-008: the BFF path and the answer of the notification preferences page, validated where they
// enter the page (AR-36 describes them on the API side). An answer that does not have the shape is
// a failed load, never a half-drawn page. SC-15: what is read here is the account's own choices;
// none of it is logged, reported or put in a URL.
import { z } from 'zod';
import { apiFetch, apiJson } from '@/lib/api-client';
import { ApiError, readApiError } from '@/lib/api-error';

export const NOTIFICATIONS_API = {
  preferences: '/api/notifications/preferences',
  /** How many reminders turning the reminder e-mails off would cancel (frame F4a). */
  scheduledReminders: '/api/reminders/scheduled/count',
} as const;

const preferenceSchema = z.object({
  eventType: z.string(),
  /** BR-008-07: an account notice is shown, never changeable. */
  locked: z.boolean(),
  channels: z.array(z.object({ channel: z.string(), enabled: z.boolean() })),
});
export type Preference = z.infer<typeof preferenceSchema>;

export const preferencesSchema = z.object({ preferences: z.array(preferenceSchema) });

/** Reads the account's preferences; an answer that does not have the shape is an error. */
export async function readPreferences(): Promise<Preference[]> {
  const parsed = preferencesSchema.safeParse(await apiJson<unknown>(NOTIFICATIONS_API.preferences));
  if (!parsed.success) throw new Error('the preferences answer has an unexpected shape');
  return parsed.data.preferences;
}

/** BR-008-01, BR-008-03: e-mail is the one channel until SPEC-025 ships WhatsApp. */
export const CHANNEL = 'EMAIL';

/**
 * BR-008-13: the optional events the page has a switch for, by card, in the order of the frame.
 * Any other event the API lists (the Radar's, the journey's, one added later) has no row: the page
 * shows only what the approved frame shows, and ignores the rest without failing.
 */
export const PROPERTY_EVENTS = ['SAVED_FILTER_NEW_PROPERTIES', 'FOLLOWED_PROPERTY_CHANGE'] as const;
export const REMINDER_EVENTS = ['PROPERTY_DATE_REMINDER'] as const;
export type SwitchEvent = (typeof PROPERTY_EVENTS | typeof REMINDER_EVENTS)[number];

/** BR-008-07, BR-008-08: the account notices, in the order of the event table. */
export const ACCOUNT_EVENTS = [
  'EMAIL_CONFIRMATION',
  'PASSWORD_RECOVERY',
  'ADVISOR_INVITATION',
] as const;

/** Whether the e-mail channel of a preference is on (BR-008-04: on unless the account turned it off). */
export function isEmailOn(preference: Preference): boolean {
  return preference.channels.find((entry) => entry.channel === CHANNEL)?.enabled ?? false;
}

/** The answer of a save: the list, and how many reminders it cancelled (frame F4d, state 6). */
const savedSchema = preferencesSchema.extend({
  // absent from an API of the release before, during a deploy
  cancelledReminders: z.number().int().nonnegative().optional(),
});

export interface SavedPreference {
  /** The saved event as the API now has it; absent when the answer could not be read. */
  preference?: Preference;
  cancelledReminders: number;
}

/**
 * BR-008-02: saves one event's e-mail choice at once. Rejects with an `ApiError` when the API
 * refuses it. A 200 means it was saved, even when the answer cannot be read.
 */
export async function saveEmailPreference(
  eventType: string,
  enabled: boolean,
): Promise<SavedPreference> {
  const response = await apiFetch(NOTIFICATIONS_API.preferences, {
    method: 'PUT',
    // only the event that changed; the answer is the whole list
    json: { preferences: [{ eventType, channel: CHANNEL, enabled }] },
  });
  if (!response.ok) throw await readApiError(response);
  const answer = savedSchema.safeParse(await response.json().catch(() => null));
  if (!answer.success) return { cancelledReminders: 0 };
  const preference = answer.data.preferences.find((item) => item.eventType === eventType);
  return {
    ...(preference ? { preference } : {}),
    cancelledReminders: answer.data.cancelledReminders ?? 0,
  };
}

const countSchema = z.object({ count: z.number().int().nonnegative() });

/** How many scheduled reminders the account has; an answer without the number is an error. */
export async function readScheduledReminderCount(): Promise<number> {
  const parsed = countSchema.safeParse(
    await apiJson<unknown>(NOTIFICATIONS_API.scheduledReminders),
  );
  if (!parsed.success) throw new Error('the reminder count answer has an unexpected shape');
  return parsed.data.count;
}

/** The account changed its preferences too often (SC-04): the limit, not a fault. */
export function isTooManyChanges(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 429 || error.code === 'TOO_MANY_REQUESTS');
}

/** A fault (network, server, an answer that is no error body), not a refusal the API explains. */
export function isSaveFault(error: unknown): boolean {
  return (
    !(error instanceof ApiError) ||
    error.status >= 500 ||
    error.code === 'UNKNOWN' ||
    error.code === 'BACKEND_UNAVAILABLE'
  );
}
