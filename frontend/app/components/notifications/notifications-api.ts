// SPEC-008: the BFF path and the answer of the notification preferences page, validated where they
// enter the page (AR-36 describes them on the API side). An answer that does not have the shape is
// a failed load, never a half-drawn page. SC-15: what is read here is the account's own choices;
// none of it is logged, reported or put in a URL.
import { z } from 'zod';

export const NOTIFICATIONS_API = {
  preferences: '/api/notifications/preferences',
} as const;

export const preferenceSchema = z.object({
  eventType: z.string(),
  /** BR-008-07: an account notice is shown, never changeable. */
  locked: z.boolean(),
  channels: z.array(z.object({ channel: z.string(), enabled: z.boolean() })),
});
export type Preference = z.infer<typeof preferenceSchema>;

export const preferencesSchema = z.object({ preferences: z.array(preferenceSchema) });

/** BR-008-01, BR-008-03: e-mail is the one channel until SPEC-025 ships WhatsApp. */
export const CHANNEL = 'EMAIL';

/**
 * BR-008-13: the optional events the page has a switch for, by card, in the order of the frame.
 * Any other event the API lists (the Radar's, the journey's, one added later) has no row: the page
 * shows only what the approved frame shows, and ignores the rest without failing.
 */
export const PROPERTY_EVENTS = ['SAVED_FILTER_NEW_PROPERTIES', 'FOLLOWED_PROPERTY_CHANGE'] as const;
export const REMINDER_EVENTS = ['PROPERTY_DATE_REMINDER'] as const;
export const SWITCH_EVENTS = [...PROPERTY_EVENTS, ...REMINDER_EVENTS] as const;
export type SwitchEvent = (typeof SWITCH_EVENTS)[number];

/** BR-008-07, BR-008-08: the account notices, in the order of the event table. */
export const ACCOUNT_EVENTS = [
  'EMAIL_CONFIRMATION',
  'PASSWORD_RECOVERY',
  'ADVISOR_INVITATION',
] as const;
export type AccountEvent = (typeof ACCOUNT_EVENTS)[number];

/** Whether the e-mail channel of a preference is on (BR-008-04: on unless the account turned it off). */
export function isEmailOn(preference: Preference): boolean {
  return preference.channels.find((entry) => entry.channel === CHANNEL)?.enabled ?? false;
}
