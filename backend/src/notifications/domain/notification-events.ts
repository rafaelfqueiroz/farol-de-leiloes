// SPEC-008 BR-008-13: the notification events as data, and what is resolved from them: which events
// can reach an account (BR-008-05), the defaults (BR-008-04) and whether a requested change is
// allowed (BR-008-03, BR-008-07). Pure (AR-05): nothing but arguments in and values out.
import type { Persona } from '../../access/domain/personas.js';
import type { Pause } from './net-changes.js';

/** BR-008-01, BR-008-03: the channels that exist. WhatsApp is not one until SPEC-025 ships it. */
export const NOTIFICATION_CHANNELS = ['EMAIL'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** BR-008-13: how an event reaches its recipient. */
export type Delivery = 'ACCOUNT' | 'DIGEST' | 'INDIVIDUAL';

export type Phase = 'F1' | 'F2';

export interface NotificationEvent {
  readonly type: string;
  readonly delivery: Delivery;
  /** BR-008-07: an account event cannot be turned off. */
  readonly optional: boolean;
  /** BR-008-05: the personas the event can reach; an account holding any of them is offered it. */
  readonly personas: readonly Persona[];
  readonly phase: Phase;
  readonly channels: readonly NotificationChannel[];
}

const EVERY_PERSONA: readonly Persona[] = ['searcher', 'advisor', 'investor', 'self_advised'];
const EMAIL_ONLY: readonly NotificationChannel[] = ['EMAIL'];

function event(
  type: string,
  delivery: Delivery,
  phase: Phase,
  personas: readonly Persona[],
): NotificationEvent {
  return {
    type,
    delivery,
    optional: delivery !== 'ACCOUNT', // BR-008-07
    personas,
    phase,
    channels: EMAIL_ONLY,
  };
}

/** BR-008-13: exactly these, in this order (the order the preferences are listed in). */
export const NOTIFICATION_EVENTS = [
  // BR-008-08: account notifications go to whoever holds the account.
  event('EMAIL_CONFIRMATION', 'ACCOUNT', 'F1', EVERY_PERSONA),
  event('PASSWORD_RECOVERY', 'ACCOUNT', 'F1', EVERY_PERSONA),
  event('ADVISOR_INVITATION', 'ACCOUNT', 'F1', EVERY_PERSONA),
  // The filter's owner, whatever else the account is.
  event('SAVED_FILTER_NEW_PROPERTIES', 'DIGEST', 'F1', EVERY_PERSONA),
  event('RADAR_NEW_OPPORTUNITIES', 'DIGEST', 'F1', ['advisor', 'self_advised']),
  // A favorite's or a filter's owner, and the advisor through the Radar.
  event('FOLLOWED_PROPERTY_CHANGE', 'DIGEST', 'F1', EVERY_PERSONA),
  event('PROPERTY_DATE_REMINDER', 'INDIVIDUAL', 'F1', EVERY_PERSONA),
  event('JOURNEY_PHASE_ADVANCED', 'INDIVIDUAL', 'F2', ['investor']),
  event('JOURNEY_PHASE_OVERDUE', 'INDIVIDUAL', 'F2', ['advisor', 'investor']),
  event('JOURNEY_DOCUMENT_ADDED', 'INDIVIDUAL', 'F2', ['investor']),
  event('JOURNEY_CLOSED', 'INDIVIDUAL', 'F2', ['investor']),
] as const satisfies readonly NotificationEvent[];

/** Every event type, in table order. */
export const EVENT_TYPES: readonly string[] = NOTIFICATION_EVENTS.map((entry) => entry.type);

export type EventType = (typeof NOTIFICATION_EVENTS)[number]['type'];

export function eventOf(type: string): NotificationEvent | undefined {
  return NOTIFICATION_EVENTS.find((entry) => entry.type === type);
}

/** BR-008-05: the events that can reach an account holding `personas`, in table order. */
export function offeredEvents(personas: readonly Persona[]): NotificationEvent[] {
  return NOTIFICATION_EVENTS.filter((entry) =>
    entry.personas.some((persona) => personas.includes(persona)),
  );
}

/** BR-008-04: until a user changes it, an event is on, by e-mail. */
export const DEFAULT_PREFERENCE = { channel: 'EMAIL', enabled: true } as const;

/** A preference the account changed and so is stored; absence means the default (BR-008-04). */
export interface StoredPreference {
  readonly eventType: string;
  readonly channel: string;
  readonly enabled: boolean;
}

/** A stored preference with the record of its changes (absent on a row older than the record). */
export interface RecordedPreference extends StoredPreference {
  readonly history?: readonly { readonly enabled: boolean; readonly at: Date }[];
}

/**
 * BR-008-24: the times `channel` of `event` was off and then on again, oldest first; one still off is
 * not among them. Only a change of the value is recorded, so an "on" always ends an "off"; where that
 * "off" is no longer kept (the history is bounded), the pause is taken to have no beginning.
 */
export function pausesOf(
  event: NotificationEvent,
  channel: NotificationChannel,
  stored: readonly RecordedPreference[],
): Pause[] {
  const row = stored.find((found) => found.eventType === event.type && found.channel === channel);
  const history = [...(row?.history ?? [])].sort((a, b) => a.at.getTime() - b.at.getTime());
  const pauses: Pause[] = [];
  let from: Date | null = null;
  for (const { enabled, at } of history) {
    if (enabled) {
      pauses.push({ from: from ?? new Date(0), to: at });
      from = null;
    } else {
      from = at;
    }
  }
  return pauses;
}

export interface ResolvedPreference {
  readonly eventType: string;
  readonly delivery: Delivery;
  readonly optional: boolean;
  /** Not optional: shown, never changeable (BR-008-07). Always `!optional`; kept so a page reads the intent directly. */
  readonly locked: boolean;
  readonly channels: readonly { channel: NotificationChannel; enabled: boolean }[];
}

/** Whether `channel` of `event` is on: the stored choice, else the default (BR-008-04, BR-008-07). */
export function isPreferenceEnabled(
  event: NotificationEvent,
  channel: NotificationChannel,
  stored: readonly StoredPreference[],
): boolean {
  if (!event.optional) return true; // BR-008-07: whatever was stored
  const choice = stored.find((row) => row.eventType === event.type && row.channel === channel);
  return choice?.enabled ?? DEFAULT_PREFERENCE.enabled;
}

/** BR-008-02, BR-008-04: each offered event with its channels, the stored choices over the defaults. */
export function resolvePreferences(
  events: readonly NotificationEvent[],
  stored: readonly StoredPreference[],
): ResolvedPreference[] {
  return events.map((entry) => ({
    eventType: entry.type,
    delivery: entry.delivery,
    optional: entry.optional,
    locked: !entry.optional,
    channels: entry.channels.map((channel) => ({
      channel,
      enabled: isPreferenceEnabled(entry, channel, stored),
    })),
  }));
}

export interface PreferenceChange {
  readonly eventType: string;
  readonly channel: string;
  readonly enabled: boolean;
}

export type PreferencePlan =
  | { readonly ok: true; readonly changes: readonly PreferenceChange[] }
  | {
      readonly ok: false;
      readonly reason:
        'UNKNOWN_EVENT_TYPE' | 'EVENT_NOT_OFFERED' | 'EVENT_LOCKED' | 'CHANNEL_NOT_AVAILABLE';
      readonly eventType: string;
    };

/**
 * BR-008-02, BR-008-03, BR-008-05, BR-008-07: whether a list of changes may be applied, all of it or
 * none. Refuses an unknown type, a type the account's personas cannot receive, an account event and a
 * channel the event does not have (WhatsApp is reserved until SPEC-025). The same (type, channel)
 * twice keeps the last value, at the position of its first mention.
 */
export function planPreferenceChanges(
  personas: readonly Persona[],
  requested: readonly PreferenceChange[],
): PreferencePlan {
  const offered = offeredEvents(personas);
  const merged = new Map<string, PreferenceChange>();
  for (const change of requested) {
    const entry = eventOf(change.eventType);
    if (!entry) return { ok: false, reason: 'UNKNOWN_EVENT_TYPE', eventType: change.eventType };
    if (!offered.includes(entry)) {
      return { ok: false, reason: 'EVENT_NOT_OFFERED', eventType: change.eventType };
    }
    if (!entry.optional) return { ok: false, reason: 'EVENT_LOCKED', eventType: change.eventType };
    if (!(entry.channels as readonly string[]).includes(change.channel)) {
      return { ok: false, reason: 'CHANNEL_NOT_AVAILABLE', eventType: change.eventType };
    }
    merged.set(`${change.eventType}:${change.channel}`, change);
  }
  return { ok: true, changes: [...merged.values()] };
}
