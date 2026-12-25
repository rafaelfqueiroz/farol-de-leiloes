// SPEC-008 BR-008-12, BR-008-16, BR-008-18, BR-008-19, BR-008-27, BR-008-34 (#8): the plain-text
// daily digest of one account, out of the sections composeDigest answered. Pure; every word comes
// from the server's text file. The filter name (the user's) and the property's title and place
// (Caixa's) are put on ONE line each, so neither can forge a line of the message.
import {
  formatBrasiliaDateTime,
  formatBrasiliaDateTimeMarked,
} from '../../../common/clock/brasilia-time.js';
import { formatReais } from '../../../common/money/money.js';
import { singleLine } from '../../../common/text/single-line.js';
import { DIGEST_TEXT } from '../../../email/email-text.js';
import type { DigestItem, DigestReason, DigestSection } from '../../domain/digest.js';
import type { DigestChange } from '../../domain/net-changes.js';

/**
 * (d): where "see all" leads from a cut section, decided for now (owner, 2026-12-25). No page lists
 * only the new items; the final target is decided with the e-mail layouts.
 */
export const DIGEST_SEE_ALL_PATHS = {
  FILTER: '/saved-filters',
  FOLLOWED_CHANGES: '/favorites',
} as const satisfies Record<DigestSection['kind'], string>;

/** The preferences page (BR-008-12). */
const PREFERENCES_PATH = '/profile/notifications';

/** What the message shows of a property. */
export interface DigestMessageProperty {
  title: string | null;
  city: string | null;
  state: string | null;
}

export interface DigestMessageInput {
  /** The Brasília date of the data update, `YYYY-MM-DD` (BR-008-27, AR-22). */
  dataDate: string;
  sections: readonly DigestSection[];
  /** By filter id. */
  filterNames: ReadonlyMap<string, string>;
  /** By property code; a code with no entry is named by its number. */
  properties: ReadonlyMap<string, DigestMessageProperty>;
  /** FRONTEND_URL. */
  siteUrl: string;
  /** BR-008-12: one link that turns the digest off (`UnsubscribeLinks.linksFor`, kind `digest`). */
  unsubscribe: { headerUrl: string; pageUrl: string };
}

export interface DigestMessage {
  subject: string;
  text: string;
  /** The one-click address, for the List-Unsubscribe header (RFC 8058). */
  unsubscribeUrl: string;
}

/** Puts each value in its `{name}`, in one pass: a value is never read for placeholders. */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => values[name] ?? placeholder);
}

/** A round label, printed as stored; a list of them is kept joined by `|`. */
function roundLabels(value: DigestChange['oldValue']): string {
  return singleLine(String(value ?? '')).replaceAll('|', ' / ');
}

/** BR-008-34: a modality is stored as a code, so it is named from the text file; else left blank. */
function modalityName(value: DigestChange['oldValue']): string {
  const names: Readonly<Record<string, string>> = DIGEST_TEXT.modalities;
  const code = String(value);
  return Object.prototype.hasOwnProperty.call(names, code) ? (names[code] as string) : '';
}

/** The dates a `|`-joined list of instants holds now and did not before (BR-008-34). */
function newDates({ oldValue, newValue }: DigestChange): Date[] {
  const before = new Set(String(oldValue).split('|'));
  const now = String(newValue)
    .split('|')
    .filter((value) => !Number.isNaN(Date.parse(value)));
  const added = now.filter((value) => !before.has(value));
  return (added.length > 0 ? added : now).map((value) => new Date(value));
}

function changeLine(change: DigestChange): string {
  const template = DIGEST_TEXT.changes[change.type];
  switch (change.type) {
    case 'PRICE_DROPPED':
      // Both are decimal strings: netChanges reports a drop only from two of them (AR-17).
      return fill(template, {
        from: formatReais(String(change.oldValue)),
        to: formatReais(String(change.newValue)),
      });
    case 'MODALITY_OR_ROUND_CHANGED': {
      const name = change.field === 'modality' ? modalityName : roundLabels;
      const sides = { from: name(change.oldValue), to: name(change.newValue) };
      const named = sides.from !== '' && sides.to !== '';
      return fill(named ? template : DIGEST_TEXT.unapproved.unnamedModalityOrRound, sides);
    }
    case 'NEW_DATE': {
      const [date, ...others] = newDates(change);
      if (date && others.length === 0) {
        // The approved line says whose clock it is.
        return fill(template, { date: formatBrasiliaDateTime(date) });
      }
      const all = (date ? [date, ...others] : []).map(formatBrasiliaDateTimeMarked);
      return fill(DIGEST_TEXT.unapproved.notOneNewDate, { date: all.join(', ') });
    }
    default:
      return template;
  }
}

export function renderDigest(input: DigestMessageInput): DigestMessage {
  const { sections, filterNames, properties, siteUrl } = input;
  const date = input.dataDate.split('-').reverse().join('/');
  const filterName = (filterId: string) => singleLine(filterNames.get(filterId) ?? '');

  const reason = (way: DigestReason, words: { favorite: string; filter: string }) =>
    way.kind === 'FAVORITE'
      ? words.favorite
      : fill(words.filter, { name: filterName(way.filterId) });

  /** BR-008-12: why the property is here. An item has at least one way. */
  const why = (ways: readonly DigestReason[]) => {
    const [way, ...others] = ways;
    if (way && others.length === 0) return reason(way, DIGEST_TEXT.reasons);
    const { severalReasons } = DIGEST_TEXT.unapproved;
    return fill(severalReasons.line, {
      reasons: ways.map((each) => reason(each, severalReasons)).join('; '),
    });
  };

  const item = ({ code, kind, changes, reasons }: DigestItem) => {
    const property = properties.get(code);
    const title = singleLine(property?.title ?? '') || code;
    const place = singleLine([property?.city, property?.state].filter(Boolean).join('/'));
    const named = place ? `${title}, ${place}` : title;
    return [
      // A new one is labelled where it is named; a changed one says what changed under its name.
      kind === 'NEW' ? `- ${DIGEST_TEXT.newItem}: ${named}` : `- ${named}`,
      ...(kind === 'NEW' ? [] : changes.map(changeLine)).map((line) => `  ${line}`),
      `  ${why(reasons)}`,
      `  ${siteUrl}/auction/${encodeURIComponent(code)}`,
    ].join('\n');
  };

  const section = (part: DigestSection) => {
    const heading =
      part.kind === 'FILTER'
        ? fill(DIGEST_TEXT.filterSection, { name: filterName(part.filterId) })
        : DIGEST_TEXT.followedSection;
    const more =
      part.total > part.items.length
        ? [
            fill(DIGEST_TEXT.more, {
              shown: String(part.items.length),
              total: String(part.total),
              link: `${siteUrl}${DIGEST_SEE_ALL_PATHS[part.kind]}`,
            }),
          ]
        : [];
    return [heading, ...part.items.map(item), ...more].join('\n\n');
  };

  const footer = [
    DIGEST_TEXT.footer,
    fill(DIGEST_TEXT.preferences, { link: `${siteUrl}${PREFERENCES_PATH}` }),
    fill(DIGEST_TEXT.unsubscribe, { link: input.unsubscribe.pageUrl }),
  ].join('\n');

  return {
    subject: fill(DIGEST_TEXT.subject, { date }),
    text: [fill(DIGEST_TEXT.heading, { date }), ...sections.map(section), footer].join('\n\n'),
    unsubscribeUrl: input.unsubscribe.headerUrl,
  };
}
