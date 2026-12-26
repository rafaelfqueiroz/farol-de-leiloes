// SPEC-008 BR-008-12, BR-008-16, BR-008-18, BR-008-19, BR-008-27, BR-008-34 (#8): the daily digest
// of one account, out of the sections composeDigest answered, on the shared layout (part L, board
// E1): HTML and plain text from one list of blocks. Pure; every word comes from the server's text
// file. The filter name (the user's) and the property's type, place and title (Caixa's) are data:
// the layout holds each line to ONE line, so none can forge a line of the message, and escapes it.
// It greets nobody by name, and as an optional e-mail it has no line about replying (board E1).
import { formatBrasiliaDateTime } from '../../../common/clock/brasilia-time.js';
import { formatReais } from '../../../common/money/money.js';
import { singleLine } from '../../../common/text/single-line.js';
import { DIGEST_TEXT } from '../../../email/email-text.js';
import { fill } from '../../../email/fill-text.js';
import type { Block } from '../../../email/layout/blocks.js';
import { type RenderedEmail, renderEmail } from '../../../email/layout/render-email.js';
import { propertyName } from '../../../email/property-name.js';
import { PREFERENCES_PATH } from '../../../email/site-paths.js';
import {
  type SearchedFilter,
  savedFilterSearchPath,
} from '../../../saved-filters/domain/saved-filter-search-url.js';
import type { DigestItem, DigestReason, DigestSection } from '../../domain/digest.js';
import type { DigestChange } from '../../domain/net-changes.js';

/** Where the rest of the followed changes is (board E4c). */
const FOLLOWED_PATH = '/favorites';

/** What the message reads of a property, as the Caixa published it. */
export interface DigestMessageProperty {
  title: string | null;
  propertyType: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
}

/** A saved filter with alerts: its name, and what its "Ver todos" searches for. */
export interface DigestMessageFilter {
  name: string;
  criteria: SearchedFilter;
}

export interface DigestMessageInput {
  /** The Brasília date of the data update, `YYYY-MM-DD` (BR-008-27, AR-22). */
  dataDate: string;
  sections: readonly DigestSection[];
  /** By filter id. */
  filters: ReadonlyMap<string, DigestMessageFilter>;
  /** By property code; a code with no entry is named by its number. */
  properties: ReadonlyMap<string, DigestMessageProperty>;
  /** FRONTEND_URL. */
  siteUrl: string;
  /** BR-008-12: one link that turns the digest off (`UnsubscribeLinks.linksFor`, kind `digest`). */
  unsubscribe: { headerUrl: string; pageUrl: string };
}

export interface DigestMessage extends RenderedEmail {
  /** The one-click address, for the List-Unsubscribe header (RFC 8058). */
  unsubscribeUrl: string;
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

/**
 * The lines one change says: usually one; one per new date; none for a modality or round whose new
 * value has no name (the property is still told).
 */
function changeLines(change: DigestChange): string[] {
  const template = DIGEST_TEXT.changes[change.type];
  switch (change.type) {
    case 'PRICE_DROPPED':
      // Both are decimal strings: netChanges reports a drop only from two of them (AR-17).
      return [
        fill(template, {
          from: formatReais(String(change.oldValue)),
          to: formatReais(String(change.newValue)),
        }),
      ];
    case 'MODALITY_OR_ROUND_CHANGED': {
      const name = change.field === 'modality' ? modalityName : roundLabels;
      const sides = { from: name(change.oldValue), to: name(change.newValue) };
      if (sides.to === '') return [];
      return [fill(sides.from === '' ? DIGEST_TEXT.modalityOrRoundNow : template, sides)];
    }
    case 'NEW_DATE': {
      const dates = newDates(change);
      if (dates.length === 0) return [DIGEST_TEXT.dateChanged];
      // The approved line says whose clock it is.
      return dates.map((date) => fill(template, { date: formatBrasiliaDateTime(date) }));
    }
    default:
      return [template];
  }
}

/** A value of Caixa's as one line, so a blank one counts as absent in the short name. */
const oneLine = (value: string | null | undefined): string => singleLine(value ?? '');

/** The property's short name, as the site writes it (board E4, choice 15). */
function nameOf(code: string, property: DigestMessageProperty | undefined): string {
  return propertyName({
    code,
    title: oneLine(property?.title),
    propertyType: oneLine(property?.propertyType),
    address: {
      neighborhood: oneLine(property?.neighborhood),
      city: oneLine(property?.city),
      state: oneLine(property?.state),
    },
  });
}

export function renderDigest(input: DigestMessageInput): DigestMessage {
  const { sections, filters, properties, siteUrl } = input;
  const date = input.dataDate.split('-').reverse().join('/');
  const filterName = (filterId: string) => singleLine(filters.get(filterId)?.name ?? '');

  const reason = (way: DigestReason) =>
    way.kind === 'FAVORITE'
      ? DIGEST_TEXT.favoriteReason
      : fill(DIGEST_TEXT.filterReason, { name: filterName(way.filterId) });

  const item = ({ code, kind, changes, reasons }: DigestItem): Block => ({
    type: 'property-item',
    // A new one is labelled where it is named; a changed one says what changed under its name.
    ...(kind === 'NEW' ? { badge: DIGEST_TEXT.newItem } : {}),
    name: nameOf(code, properties.get(code)),
    url: `${siteUrl}/auction/${encodeURIComponent(code)}`,
    changes: kind === 'NEW' ? [] : changes.flatMap(changeLines),
    reason: fill(DIGEST_TEXT.reasons, { reasons: reasons.map(reason).join('; ') }),
  });

  /** Board E4c: a filter's rest is the search with its criteria; the changes', the favorites. */
  const restOf = (part: DigestSection) =>
    part.kind === 'FILTER'
      ? savedFilterSearchPath(filters.get(part.filterId)?.criteria ?? {})
      : FOLLOWED_PATH;

  const section = (part: DigestSection): Block[] => [
    {
      type: 'section',
      title:
        part.kind === 'FILTER'
          ? fill(DIGEST_TEXT.filterSection, { name: filterName(part.filterId) })
          : DIGEST_TEXT.followedSection,
    },
    ...part.items.map(item),
    ...(part.total > part.items.length
      ? [
          {
            type: 'showing',
            text: fill(DIGEST_TEXT.showing, {
              shown: String(part.items.length),
              total: String(part.total),
            }),
            link: { label: DIGEST_TEXT.seeAll, url: `${siteUrl}${restOf(part)}` },
          } as const,
        ]
      : []),
  ];

  const message = renderEmail(
    {
      subject: fill(DIGEST_TEXT.subject, { date }),
      heading: fill(DIGEST_TEXT.heading, { date }),
      blocks: sections.flatMap(section),
      footer: [
        DIGEST_TEXT.footer,
        { label: DIGEST_TEXT.preferences, url: `${siteUrl}${PREFERENCES_PATH}` },
        { label: DIGEST_TEXT.unsubscribe, url: input.unsubscribe.pageUrl },
      ],
    },
    siteUrl,
  );
  return { ...message, unsubscribeUrl: input.unsubscribe.headerUrl };
}
