// SPEC-007 BR-007-21, SPEC-008 part L: the reminder e-mail (board E2, wording E10), for a date of a
// property the person follows. The property is named as on the site (board E4, choice 15), so there
// is no line about its place. The name, the note and what the Caixa published are data: the layout
// escapes each one (#137, #144).
import { formatBrasiliaDateTime } from '../../common/clock/brasilia-time.js';
import { REMINDER_TEXT as TEXT, SUPPORT_CONTACT_TEXT } from '../../email/email-text.js';
import { fill } from '../../email/fill-text.js';
import type { EmailContent } from '../../email/layout/blocks.js';
import { type NamedProperty, propertyName } from '../../email/property-name.js';
import { greeting } from '../../email/templates/account-name.js';

export interface ReminderEmailPayload {
  userName: string;
  /** The account's state: the name is used once the address is confirmed. */
  addressConfirmed: boolean;
  property: NamedProperty;
  /**
   * The round the reminder is for (BR-007-13) and its property date, shown in Brasília time
   * (BR-003-23); null for a fixed-time reminder, which has no date to show.
   */
  round: { label: string; dateAt: Date } | null;
  /** The property's page on the site (BR-007-21). */
  propertyUrl: string;
  /** The person's own note. */
  description: string | null;
  /** The reminder's send time; shown in Brasília time when there is no date (a fixed-time one). */
  sendAt: Date;
  /** The notification preferences on the site. */
  preferencesUrl: string;
  /** The page that turns reminder e-mails off; absent when the server builds no such link. */
  unsubscribeUrl?: string;
  supportAddress: string;
}

const dateOf = (instant: Date): string =>
  fill(TEXT.date, { date: formatBrasiliaDateTime(instant) });

export function getReminderEmail(payload: ReminderEmailPayload): EmailContent {
  const { property, round, description, unsubscribeUrl } = payload;
  // BR-007-21: the round and its date, not the send time; a fixed-time reminder has only its time.
  const when = round
    ? { label: fill(TEXT.round, { round: round.label }), value: dateOf(round.dateAt) }
    : { label: TEXT.fixedTime, value: dateOf(payload.sendAt) };
  return {
    subject: fill(TEXT.subject, { code: property.code }),
    heading: TEXT.heading,
    blocks: [
      greeting(payload.userName, payload.addressConfirmed),
      { type: 'paragraph', text: TEXT.intro },
      {
        type: 'property-card',
        name: propertyName(property),
        details: [{ label: TEXT.code, value: property.code }, when],
      },
      ...(description
        ? [{ type: 'box', label: TEXT.note, text: description, keepLineBreaks: true } as const]
        : []),
      { type: 'button', label: TEXT.button, url: payload.propertyUrl, textForm: 'labelled' },
    ],
    footer: [
      TEXT.footer,
      { label: TEXT.preferences, url: payload.preferencesUrl },
      // BR-008-12: the link that stops this kind of e-mail and no other.
      ...(unsubscribeUrl === undefined ? [] : [{ label: TEXT.unsubscribe, url: unsubscribeUrl }]),
      fill(SUPPORT_CONTACT_TEXT, { address: payload.supportAddress }),
    ],
  };
}
