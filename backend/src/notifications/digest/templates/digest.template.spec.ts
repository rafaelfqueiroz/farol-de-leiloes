// SPEC-008 BR-008-12, BR-008-16, BR-008-18, BR-008-19, BR-008-27, BR-008-34 (#8): the plain-text
// digest. The wording is not approved: the text file holds placeholders that name the rule, and these
// specs read them from there, so approving the text changes no expectation.
import { describe, expect, it } from 'vitest';
import { PhaseModality } from '../../../auctions/domain/modality.js';
import { DIGEST_TEXT } from '../../../email/email-text.js';
import { composeDigest, type DigestItem, type DigestSection } from '../../domain/digest.js';
import { DIGEST_SEE_ALL_PATHS, type DigestMessageInput, renderDigest } from './digest.template.js';

const SITE = 'https://app.example.test';
const FILTER = 'f1';
const filled = (template: string, values: Record<string, string> = {}) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, value), template);

const item = (code: string, changes: Partial<DigestItem> = {}): DigestItem => ({
  code,
  kind: 'NEW',
  changes: [],
  reasons: [{ kind: 'FILTER', filterId: FILTER }],
  changedAt: null,
  ...changes,
});
const filterSection = (items: DigestItem[], total = items.length): DigestSection => ({
  kind: 'FILTER',
  filterId: FILTER,
  items,
  total,
});
const render = (sections: DigestSection[], changes: Partial<DigestMessageInput> = {}) =>
  renderDigest({
    dataDate: '2099-03-09',
    sections,
    filterNames: new Map([[FILTER, 'Natal casas']]),
    properties: new Map([['A1', { title: 'Casa em Natal', city: 'NATAL', state: 'RN' }]]),
    siteUrl: SITE,
    unsubscribe: {
      headerUrl: `${SITE}/api/unsubscribe/token-ficticio`,
      pageUrl: `${SITE}/avisos/cancelar#token-ficticio`,
    },
    ...changes,
  });
const links = (text: string) => text.match(/https:\/\/\S+\/auction\/\S+/g) ?? [];

/** The sections composeDigest answers for `count` new properties of one filter. */
function sectionsOf(count: number): DigestSection[] {
  const codes = Array.from({ length: count }, (_, i) => `N${String(i).padStart(2, '0')}`);
  return composeDigest({
    favorites: [],
    filters: [
      {
        filterId: FILTER,
        known: [],
        following: [],
        matching: codes,
        enabledAt: new Date('2099-03-01T00:00:00.000Z'),
      },
    ],
    changes: [],
    properties: new Map(),
    previousDigestAt: null,
    upTo: new Date('2099-03-09T09:40:00.000Z'),
    sectionLimit: 10,
    enabled: { savedFilterNewProperties: true, followedPropertyChanges: true },
  }).sections;
}

describe('the digest’s subject and frame', () => {
  it('BR-008-27: the subject and the heading give the date of the data update', () => {
    const { subject, text } = render([filterSection([item('A1')])]);

    expect(subject).toBe(filled(DIGEST_TEXT.subject, { date: '09/03/2099' }));
    expect(text.split('\n')[0]).toBe(filled(DIGEST_TEXT.heading, { date: '09/03/2099' }));
  });

  it('BR-008-12: says why it was received and links to the preferences page', () => {
    const { text } = render([filterSection([item('A1')])]);

    expect(text).toContain(DIGEST_TEXT.footer);
    expect(text).toContain(
      filled(DIGEST_TEXT.preferences, { link: `${SITE}/profile/notifications` }),
    );
  });

  it('BR-008-12: carries the one-click address for the header and the page link in the body', () => {
    const { text, unsubscribeUrl } = render([filterSection([item('A1')])]);

    expect(unsubscribeUrl).toBe(`${SITE}/api/unsubscribe/token-ficticio`);
    expect(text).toContain(
      filled(DIGEST_TEXT.unsubscribe, { link: `${SITE}/avisos/cancelar#token-ficticio` }),
    );
    expect(text).not.toContain('/api/unsubscribe/');
  });

  it('with no section (0 items), holds no property and no section heading', () => {
    const { text } = render(sectionsOf(0));

    expect(sectionsOf(0)).toEqual([]);
    expect(links(text)).toEqual([]);
    expect(text).not.toContain(DIGEST_TEXT.followedSection);
  });
});

describe('BR-008-27: sections', () => {
  it.each([
    [1, 1],
    [10, 10],
    [25, 10],
  ])('with %i items shows %i', (total, shown) => {
    const { text } = render(sectionsOf(total));
    const more = filled(DIGEST_TEXT.more, {
      shown: String(shown),
      total: String(total),
      link: `${SITE}${DIGEST_SEE_ALL_PATHS.FILTER}`,
    });

    expect(links(text)).toHaveLength(shown);
    expect(text.includes(more)).toBe(total > shown);
  });

  it('(d) links the rest of a filter and of the followed changes to one constant each', () => {
    expect(DIGEST_SEE_ALL_PATHS).toEqual({
      FILTER: '/saved-filters',
      FOLLOWED_CHANGES: '/favorites',
    });
    const followed: DigestSection = {
      kind: 'FOLLOWED_CHANGES',
      items: [item('A1', { kind: 'CHANGED', reasons: [{ kind: 'FAVORITE' }] })],
      total: 2,
    };

    expect(render([followed]).text).toContain(
      filled(DIGEST_TEXT.more, { shown: '1', total: '2', link: `${SITE}/favorites` }),
    );
  });

  it('names the filter of a section, then the followed changes', () => {
    const followed: DigestSection = {
      kind: 'FOLLOWED_CHANGES',
      items: [item('B2', { reasons: [{ kind: 'FAVORITE' }] })],
      total: 1,
    };
    const { text } = render([filterSection([item('A1')]), followed]);

    const filterAt = text.indexOf(filled(DIGEST_TEXT.filterSection, { name: 'Natal casas' }));
    const followedAt = text.indexOf(DIGEST_TEXT.followedSection);
    expect(filterAt).toBeGreaterThan(0);
    expect(followedAt).toBeGreaterThan(filterAt);
  });
});

describe('an item', () => {
  it('BR-008-27: the property, its place and the link to its page', () => {
    const { text } = render([filterSection([item('A1')])]);

    expect(text).toContain('Casa em Natal - NATAL/RN');
    expect(text).toContain(`${SITE}/auction/A1`);
    expect(text).toContain(DIGEST_TEXT.newItem);
  });

  it('is named by its code when the property has no title or place', () => {
    const { text } = render([filterSection([item('Z/9')])]);

    expect(text).toContain('- Z/9\n');
    expect(text).toContain(`${SITE}/auction/Z%2F9`);
  });

  it('BR-008-12, BR-008-19: names every way the property is followed', () => {
    const reasons: DigestItem['reasons'] = [
      { kind: 'FAVORITE' },
      { kind: 'FILTER', filterId: FILTER },
    ];
    const { text } = render([filterSection([item('A1', { reasons })])]);

    expect(text).toContain(
      filled(DIGEST_TEXT.reasons, {
        reasons: `${DIGEST_TEXT.favoriteReason}; ${filled(DIGEST_TEXT.filterReason, { name: 'Natal casas' })}`,
      }),
    );
  });

  const at = new Date('2099-03-09T09:00:00.000Z');
  const change = (
    type: DigestItem['changes'][number]['type'],
    oldValue: string | boolean | null = null,
    newValue: string | boolean | null = null,
  ) => ({ type, field: 'x', oldValue, newValue, at });
  const changedText = (...changes: DigestItem['changes']) =>
    render([filterSection([item('A1', { kind: 'CHANGED', changes })])]).text;

  it('BR-008-18: says each change, in order, and no "new"', () => {
    const text = changedText(
      change('BECAME_UNAVAILABLE'),
      change('RETURNED'),
      change('STARTED_FINANCING'),
      change('STARTED_FGTS'),
    );

    const lines = [
      DIGEST_TEXT.changes.BECAME_UNAVAILABLE,
      DIGEST_TEXT.changes.RETURNED,
      DIGEST_TEXT.changes.STARTED_FINANCING,
      DIGEST_TEXT.changes.STARTED_FGTS,
    ];
    expect(text).toContain(lines.map((line) => `  ${line}`).join('\n'));
    expect(text).not.toContain(DIGEST_TEXT.newItem);
  });

  it('BR-008-34, AR-17: a price drop in reais from the decimal strings', () => {
    expect(changedText(change('PRICE_DROPPED', '150000.00', '99999.90'))).toContain(
      filled(DIGEST_TEXT.changes.PRICE_DROPPED, { from: 'R$ 150.000,00', to: 'R$ 99.999,90' }),
    );
  });

  const changedField = (field: string, oldValue: string | null, newValue: string | null) =>
    changedText({ ...change('MODALITY_OR_ROUND_CHANGED', oldValue, newValue), field });
  const moved = (from: string, to: string) =>
    filled(DIGEST_TEXT.changes.MODALITY_OR_ROUND_CHANGED, { from, to });

  it.each(['rounds', 'currentRound'])(
    'a round change (%s), its labels read apart as Caixa names them',
    (field) => {
      expect(changedField(field, '1º Leilão|2º Leilão', 'Venda Direta')).toContain(
        moved('1º Leilão / 2º Leilão', 'Venda Direta'),
      );
    },
  );

  it.each(Object.values(PhaseModality))(
    'BR-008-34: a change of modality to or from %s prints no stored code',
    (code) => {
      const other =
        code === PhaseModality.SFI_AUCTION ? PhaseModality.OPEN_BIDDING : PhaseModality.SFI_AUCTION;

      for (const [from, to] of [
        [code, other],
        [other, code],
      ] as const) {
        const text = changedField('modality', from, to);

        for (const stored of Object.values(PhaseModality)) expect(text).not.toContain(stored);
        expect(text).toContain(moved(DIGEST_TEXT.modalities[from], DIGEST_TEXT.modalities[to]));
      }
    },
  );

  it('BR-008-34: each modality has its own name', () => {
    const names = Object.values(PhaseModality).map((code) => DIGEST_TEXT.modalities[code]);

    expect(new Set(names).size).toBe(Object.values(PhaseModality).length);
  });

  it('BR-008-34: a modality with none before, or one with no name, is left blank', () => {
    const to = DIGEST_TEXT.modalities[PhaseModality.ONLINE_SALES];

    for (const before of [null, 'SOMETHING_ELSE', 'constructor']) {
      expect(changedField('modality', before, PhaseModality.ONLINE_SALES)).toContain(moved('', to));
    }
  });

  it('BR-008-34: the new dates only, in Brasília time', () => {
    const before = '2099-04-01T13:00:00.000Z|open';
    const after = '2099-04-01T13:00:00.000Z|2099-04-15T13:30:00.000Z';

    expect(changedText(change('NEW_DATE', before, after))).toContain(
      filled(DIGEST_TEXT.changes.NEW_DATE, { date: '15/04/2099 10:30 (horário de Brasília)' }),
    );
    // Only the order changed: every date is given.
    const swapped = '2099-04-15T13:30:00.000Z|2099-04-01T13:00:00.000Z';
    expect(changedText(change('NEW_DATE', after, swapped))).toContain(
      '15/04/2099 10:30 (horário de Brasília), 01/04/2099 10:00 (horário de Brasília)',
    );
    // No date at all any more, and a value that is no date: nothing is invented.
    for (const value of ['open', 'x', null]) {
      expect(changedText(change('NEW_DATE', before, value))).toContain(
        filled(DIGEST_TEXT.changes.NEW_DATE, { date: '' }),
      );
    }
  });

  it('keeps a filter name and Caixa’s text on one line, and reads no placeholder in them', () => {
    const { text } = render([filterSection([item('A1')])], {
      filterNames: new Map([[FILTER, 'nome\nBR forged {link}\u202E']]),
      properties: new Map([
        ['A1', { title: 'Casa\r\nhttps://evil.example.test', city: null, state: 'RN' }],
      ]),
    });

    expect(text).toContain(filled(DIGEST_TEXT.filterSection, { name: 'nome BR forged {link}' }));
    expect(text).toContain('Casa https://evil.example.test - RN');
    expect(text).not.toContain('\u202E');
  });
});
