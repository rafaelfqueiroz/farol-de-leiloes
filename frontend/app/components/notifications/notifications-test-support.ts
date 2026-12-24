// Fixtures of the notification preferences page's tests: the answers of GET and PUT
// /api/notifications/preferences (SPEC-008 AR-36), in the shape the BFF hands to the browser.
// Invented accounts only, never real data.
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export interface PreferenceFixture {
  eventType: string;
  delivery: 'ACCOUNT' | 'DIGEST' | 'INDIVIDUAL';
  optional: boolean;
  locked: boolean;
  channels: { channel: 'EMAIL'; enabled: boolean }[];
}

const account = (eventType: string): PreferenceFixture => ({
  eventType,
  delivery: 'ACCOUNT',
  optional: false,
  locked: true,
  channels: [{ channel: 'EMAIL', enabled: true }],
});

export const optional = (
  eventType: string,
  delivery: 'DIGEST' | 'INDIVIDUAL',
  enabled = true,
): PreferenceFixture => ({
  eventType,
  delivery,
  optional: true,
  locked: false,
  channels: [{ channel: 'EMAIL', enabled }],
});

/** BR-008-13: the three account events, in the order the API lists them. */
export const ACCOUNT_FIXTURES = [
  account('EMAIL_CONFIRMATION'),
  account('PASSWORD_RECOVERY'),
  account('ADVISOR_INVITATION'),
];

/** What an investor gets: the three optional events of the frame, all on by default (BR-008-04). */
export const PREFERENCES: PreferenceFixture[] = [
  ...ACCOUNT_FIXTURES,
  optional('SAVED_FILTER_NEW_PROPERTIES', 'DIGEST'),
  optional('FOLLOWED_PROPERTY_CHANGE', 'DIGEST'),
  optional('PROPERTY_DATE_REMINDER', 'INDIVIDUAL'),
];

export const answer = (preferences: PreferenceFixture[]) => json({ preferences });

/** The list with one optional event set to `enabled`. */
export function withEvent(
  preferences: readonly PreferenceFixture[],
  eventType: string,
  enabled: boolean,
): PreferenceFixture[] {
  return preferences.map((item) =>
    item.eventType === eventType
      ? { ...item, channels: item.channels.map((channel) => ({ ...channel, enabled })) }
      : item,
  );
}

/** The accessible names of the three switches of the frame. */
export const SWITCHES = {
  newProperties: 'Novos imóveis nos seus filtros salvos',
  changes: 'Mudanças nos imóveis que você acompanha',
  reminders: 'Lembretes de data de leilão',
} as const;

/** SPEC-008 frame F4a: how many reminders turning reminder e-mails off would cancel. */
export const SCHEDULED_COUNT_URL = '/api/reminders/scheduled/count';

/**
 * A `fetch` for the reminder dialog's own tests: the account's reminder e-mails on (or off). Every
 * other call goes to `other`.
 */
export function fetchWithReminderEmails(
  enabled: boolean,
  other: (url: string, init?: RequestInit) => Promise<Response> = async (url) => {
    throw new Error(`unexpected call ${url}`);
  },
) {
  return async (url: string, init?: RequestInit): Promise<Response> =>
    url === '/api/notifications/preferences' && (init?.method ?? 'GET') === 'GET'
      ? answer(withEvent(PREFERENCES, 'PROPERTY_DATE_REMINDER', enabled))
      : other(url, init);
}
