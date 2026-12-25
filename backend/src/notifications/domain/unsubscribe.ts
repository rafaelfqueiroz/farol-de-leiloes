// SPEC-008 BR-008-12 (#8, owner decisions of 2026-12-22 to 24): one-click unsubscribe on the optional
// e-mails. A link turns off only the kind of e-mail it came from, and undo gives back only what that
// link turned off. Pure (AR-05): the stored choices and their history come in as arguments.
import {
  DEFAULT_PREFERENCE,
  eventOf,
  isPreferenceEnabled,
  type EventType,
  type StoredPreference,
} from './notification-events.js';

/** The kinds of optional e-mail: the daily digest and the property date reminder. */
export const UNSUBSCRIBE_KINDS = ['digest', 'reminder'] as const;
export type UnsubscribeKind = (typeof UNSUBSCRIBE_KINDS)[number];

const KIND_EVENTS: Record<UnsubscribeKind, readonly EventType[]> = {
  digest: ['SAVED_FILTER_NEW_PROPERTIES', 'FOLLOWED_PROPERTY_CHANGE'],
  reminder: ['PROPERTY_DATE_REMINDER'],
};

/** The events a link of `kind` turns off. */
export function unsubscribeEventsOf(kind: UnsubscribeKind): readonly EventType[] {
  return KIND_EVENTS[kind];
}

/** Where a preference was changed from: a link of an e-mail, or the preferences page. */
export const PREFERENCE_SOURCES = ['ONE_CLICK', 'PREFERENCES_PAGE'] as const;
export type PreferenceSource = (typeof PREFERENCE_SOURCES)[number];

/** How many entries of one preference's history are kept, the oldest leaving first (AR-15). */
export const MAX_PREFERENCE_HISTORY = 20;

/**
 * BR-008-12 (owner decision of 2026-12-25): a link's undo works for 24 hours after that link's own
 * off. Turning off has no time limit.
 */
export const UNDO_WINDOW_MS = 24 * 60 * 60 * 1000;

/** One entry of a preference's history: the audit record, and what undo reads. */
export interface PreferenceHistoryEntry {
  readonly enabled: boolean;
  readonly at: Date;
  readonly source: PreferenceSource;
  /** The link that made it; absent for the preferences page and for an off of what was already off. */
  readonly link?: string | null;
}

export interface PreferenceWithHistory extends StoredPreference {
  readonly history?: readonly PreferenceHistoryEntry[] | null;
}

/** The events of `kind` whose e-mail is still on (BR-008-04: on until a stored choice says off). */
export function eventsStillOn(
  kind: UnsubscribeKind,
  stored: readonly StoredPreference[],
): EventType[] {
  return KIND_EVENTS[kind].filter((type) => {
    const event = eventOf(type);
    return event !== undefined && isPreferenceEnabled(event, DEFAULT_PREFERENCE.channel, stored);
  });
}

/** Whether nothing of `kind` is left to turn off. */
export function isKindOff(kind: UnsubscribeKind, stored: readonly StoredPreference[]): boolean {
  return eventsStillOn(kind, stored).length === 0;
}

/**
 * The events undo may turn on again for `link` at `now`: still off, their LATEST entry is that link
 * turning them off, and that entry is less than UNDO_WINDOW_MS old. A later off, from the
 * preferences page or another link, is the latest entry instead.
 */
export function eventsToRestore(
  kind: UnsubscribeKind,
  stored: readonly PreferenceWithHistory[],
  link: string,
  now: Date,
): EventType[] {
  return KIND_EVENTS[kind].filter((type) => {
    const row = stored.find(
      (entry) => entry.eventType === type && entry.channel === DEFAULT_PREFERENCE.channel,
    );
    const latest = row?.history?.slice(-1)[0];
    return (
      row?.enabled === false &&
      latest?.enabled === false &&
      latest.link === link &&
      now.getTime() - latest.at.getTime() < UNDO_WINDOW_MS
    );
  });
}

const ID_BYTES = 12;
const PAYLOAD_BYTES = ID_BYTES + 1;
const ACCOUNT_ID = /^[a-f0-9]{24}$/i;

/** The bytes a token seals: the account id, then the kind (1 the digest, 2 the reminder). */
export function encodeUnsubscribePayload(accountId: string, kind: UnsubscribeKind): Uint8Array {
  if (!ACCOUNT_ID.test(accountId)) throw new Error('Not an account id');
  const bytes = new Uint8Array(PAYLOAD_BYTES);
  for (let index = 0; index < ID_BYTES; index += 1) {
    bytes[index] = Number.parseInt(accountId.slice(index * 2, index * 2 + 2), 16);
  }
  bytes[ID_BYTES] = UNSUBSCRIBE_KINDS.indexOf(kind) + 1;
  return bytes;
}

export function decodeUnsubscribePayload(
  bytes: Uint8Array,
): { accountId: string; kind: UnsubscribeKind } | null {
  if (bytes.length !== PAYLOAD_BYTES) return null;
  // the length is checked above, so the byte is there
  const kind = UNSUBSCRIBE_KINDS[(bytes[ID_BYTES] as number) - 1];
  if (!kind) return null;
  const accountId = Array.from(bytes.slice(0, ID_BYTES), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return { accountId, kind };
}

/**
 * The two addresses of one link. `headerUrl` goes in List-Unsubscribe: a mail program POSTs to it
 * (RFC 8058). `pageUrl` is the link in the e-mail's body: the token is in the fragment, which a
 * browser never sends to a server, so no log holds it.
 */
export function unsubscribeUrls(
  siteUrl: string,
  token: string,
): { headerUrl: string; pageUrl: string } {
  return {
    headerUrl: `${siteUrl}/api/unsubscribe/${token}`,
    pageUrl: `${siteUrl}/avisos/cancelar#${token}`,
  };
}
