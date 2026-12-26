// SPEC-008 BR-008-12, BR-008-16, BR-008-18, BR-008-19, BR-008-27, BR-008-34 (#8): the daily digest,
// HTML and plain text, on the shared layout (part L, board E1). The approved wording is asserted as
// written (owner, 2026-12-25), never read back from the text file.
import { parse } from 'parse5';
import { describe, expect, it } from 'vitest';
import { PhaseModality } from '../../../auctions/domain/modality.js';
import { attributeOf, elementsOf, textOf } from '../../../common/html/html-tree.js';
import { DIGEST_TEXT } from '../../../email/email-text.js';
import { composeDigest, type DigestItem, type DigestSection } from '../../domain/digest.js';
import {
  type DigestMessageInput,
  type DigestMessageProperty,
  renderDigest,
} from './digest.template.js';

const SITE = 'https://app.example.test';
const FILTER = 'f1';
const FOLLOWED_HEADING = 'Mudanças nos imóveis que você acompanha';
const FOOTER = [
  'Você recebe este e-mail porque tem favoritos ou filtros salvos com alerta ligado.',
  `Ajustar preferências: ${SITE}/profile/notifications`,
  `Não quero mais receber este resumo: ${SITE}/avisos/cancelar#token-ficticio`,
].join('\n');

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
/** What the Caixa published of a property; only what a case is about is given. */
const facts = (changes: Partial<DigestMessageProperty> = {}): DigestMessageProperty => ({
  title: 'Titulo ficticio da Caixa',
  propertyType: 'Casa',
  neighborhood: null,
  city: 'Natal',
  state: 'RN',
  ...changes,
});
const SEARCH = `${SITE}/search?state=RN&city=Natal&propertyType=Casa`;
const filtersOf = (...names: [string, string][]) =>
  new Map(
    names.map(([id, name]) => [
      id,
      { name, criteria: { state: 'RN', city: ['Natal'], propertyType: ['Casa'] } },
    ]),
  );
const render = (sections: DigestSection[], changes: Partial<DigestMessageInput> = {}) =>
  renderDigest({
    dataDate: '2099-03-09',
    sections,
    filters: filtersOf([FILTER, 'Natal casas']),
    properties: new Map([['A1', facts({ neighborhood: 'Tirol' })]]),
    siteUrl: SITE,
    unsubscribe: {
      headerUrl: `${SITE}/api/unsubscribe/token-ficticio`,
      pageUrl: `${SITE}/avisos/cancelar#token-ficticio`,
    },
    ...changes,
  });
const links = (text: string) => text.match(/https:\/\/\S+\/auction\/\S+/g) ?? [];
const elements = (html: string, tag: string) =>
  elementsOf(parse(html)).filter((element) => element.tagName === tag);
const anchors = (html: string) =>
  elements(html, 'a').map((anchor) => [textOf(anchor), attributeOf(anchor, 'href')]);
const lines = (html: string, tag: 'h2' | 'p') => elements(html, tag).map((each) => textOf(each));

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

    expect(subject).toBe('Seu resumo de imóveis de 09/03/2099');
    expect(text.split('\n')[0]).toBe('Seu resumo de imóveis de 09/03/2099');
  });

  it('BR-008-27: the html gives the same date in its title and heading', () => {
    const { html } = render([filterSection([item('A1')])]);

    for (const tag of ['title', 'h1']) {
      expect(elements(html, tag).map((each) => textOf(each))).toEqual([
        'Seu resumo de imóveis de 09/03/2099',
      ]);
    }
  });

  it('BR-008-12: ends with why it was received and the preferences and unsubscribe links', () => {
    const { text } = render([filterSection([item('A1')])]);

    expect(text.endsWith(`\n\n${FOOTER}\n`)).toBe(true);
  });

  it('BR-008-12: carries the one-click address for the header, never in the body', () => {
    const { html, text, unsubscribeUrl } = render([filterSection([item('A1')])]);

    expect(unsubscribeUrl).toBe(`${SITE}/api/unsubscribe/token-ficticio`);
    expect(text).not.toContain('/api/unsubscribe/');
    expect(html).not.toContain('/api/unsubscribe/');
  });

  it('BR-008-12: in the html the footer phrases are the preferences and unsubscribe links', () => {
    const { html } = render([filterSection([item('A1')])]);

    expect(anchors(html).slice(-2)).toEqual([
      ['Ajustar preferências', `${SITE}/profile/notifications`],
      ['Não quero mais receber este resumo', `${SITE}/avisos/cancelar#token-ficticio`],
    ]);
  });

  it('has no line about replying: the footer is the approved one and no more', () => {
    const { html, text } = render([filterSection([item('A1')])]);

    for (const part of [html, text]) expect(part).not.toContain('responda');
  });

  it('with no section (0 items), holds no property and no section heading', () => {
    const { html, text } = render(sectionsOf(0));
    expect(elements(html, 'h2')).toEqual([]);

    expect(sectionsOf(0)).toEqual([]);
    expect(links(text)).toEqual([]);
    expect(text).not.toContain(FOLLOWED_HEADING);
  });

  it('BR-008-34: no placeholder is left in the wording', () => {
    expect(JSON.stringify(DIGEST_TEXT)).not.toMatch(/BR-\d/);
  });
});

describe('BR-008-27: sections', () => {
  it.each([
    [1, 1],
    [10, 10],
    [25, 10],
  ])('with %i items shows %i', (total, shown) => {
    const { html, text } = render(sectionsOf(total));
    const more = `Mostrando ${shown} de ${total}. Ver todos: ${SEARCH}`;

    expect(links(text)).toHaveLength(shown);
    expect(text.includes(more)).toBe(total > shown);
    expect(text.includes('Mostrando')).toBe(total > shown);
    expect(anchors(html).filter(([, href]) => href?.includes('/auction/'))).toHaveLength(shown);
    expect(anchors(html).filter(([words]) => words === 'Ver todos')).toEqual(
      total > shown ? [['Ver todos', SEARCH]] : [],
    );
    expect(lines(html, 'p').includes(`Mostrando ${shown} de ${total}. Ver todos`)).toBe(
      total > shown,
    );
  });

  it('board E4c: "Ver todos" of a filter is the search with its criteria, of followed changes the favorites', () => {
    const followed: DigestSection = {
      kind: 'FOLLOWED_CHANGES',
      items: [item('A1', { kind: 'CHANGED', reasons: [{ kind: 'FAVORITE' }] })],
      total: 2,
    };
    const filters = new Map([
      [FILTER, { name: 'Natal casas', criteria: { state: 'rn', minDiscount: '40.00' } }],
    ]);

    const { html, text } = render([filterSection([item('B2')], 3), followed], { filters });

    expect(text).toContain(`Mostrando 1 de 3. Ver todos: ${SITE}/search?state=RN&minDiscount=40\n`);
    expect(text).toContain(`Mostrando 1 de 2. Ver todos: ${SITE}/favorites\n`);
    expect(anchors(html).filter(([words]) => words === 'Ver todos')).toEqual([
      ['Ver todos', `${SITE}/search?state=RN&minDiscount=40`],
      ['Ver todos', `${SITE}/favorites`],
    ]);
  });

  it('board E4c: each filter’s "Ver todos" searches with that filter’s own criteria', () => {
    const second: DigestSection = {
      kind: 'FILTER',
      filterId: 'f2',
      items: [item('B2', { reasons: [{ kind: 'FILTER', filterId: 'f2' }] })],
      total: 2,
    };
    const filters = new Map([
      [FILTER, { name: 'Natal casas', criteria: { state: 'RN' } }],
      ['f2', { name: 'São Paulo', criteria: { state: 'SP' } }],
    ]);

    const { html } = render([filterSection([item('A1')], 2), second], { filters });

    expect(anchors(html).filter(([words]) => words === 'Ver todos')).toEqual([
      ['Ver todos', `${SITE}/search?state=RN`],
      ['Ver todos', `${SITE}/search?state=SP`],
    ]);
  });

  it('names the filter of a section, then the followed changes', () => {
    const followed: DigestSection = {
      kind: 'FOLLOWED_CHANGES',
      items: [item('B2', { reasons: [{ kind: 'FAVORITE' }] })],
      total: 1,
    };
    const { text } = render([filterSection([item('A1')]), followed]);

    const filterAt = text.indexOf('\n\nNovidades no filtro "Natal casas"\n\n');
    const followedAt = text.indexOf(`\n\n${FOLLOWED_HEADING}\n\n`);
    expect(filterAt).toBeGreaterThan(0);
    expect(followedAt).toBeGreaterThan(filterAt);
  });

  it('BR-008-27: heads each section in the html too', () => {
    const followed: DigestSection = {
      kind: 'FOLLOWED_CHANGES',
      items: [item('B2', { reasons: [{ kind: 'FAVORITE' }] })],
      total: 1,
    };
    const { html } = render([filterSection([item('A1')]), followed]);

    expect(lines(html, 'h2')).toEqual(['Novidades no filtro "Natal casas"', FOLLOWED_HEADING]);
  });
});

describe('an item', () => {
  it('BR-008-16: a new one is labelled on its own line, then why and the link', () => {
    const { html, text } = render([filterSection([item('A1')])]);

    expect(anchors(html)[0]).toEqual(['Casa em Tirol, Natal/RN', `${SITE}/auction/A1`]);
    expect(elements(html, 'span').map((each) => textOf(each))).toContain('Novo');
    expect(text).toContain(
      [
        '- Novo: Casa em Tirol, Natal/RN',
        '  Você acompanha porque: filtro "Natal casas"',
        `  ${SITE}/auction/A1`,
      ].join('\n'),
    );
  });

  it('BR-008-12: a favorite says it is one', () => {
    const reasons: DigestItem['reasons'] = [{ kind: 'FAVORITE' }];
    const { text } = render([filterSection([item('A1', { reasons })])]);

    expect(text).toContain('\n  Você acompanha porque: está nos seus favoritos\n');
  });

  it.each([
    ['with no neighbourhood', facts(), 'Casa em Natal/RN'],
    ['with no type', facts({ propertyType: null }), 'Titulo ficticio da Caixa, Natal/RN'],
    ['with no type nor title', facts({ propertyType: null, title: null }), 'Imóvel em Natal/RN'],
    [
      'with a title of line breaks only',
      facts({ propertyType: null, title: '\r\n' }),
      'Imóvel em Natal/RN',
    ],
  ])('board E4: is named by the site’s short name, %s', (_case, property, name) => {
    const { html, text } = render([filterSection([item('A1')])], {
      properties: new Map([['A1', property]]),
    });

    expect(text).toContain(`- Novo: ${name}\n`);
    expect(anchors(html)[0]?.[0]).toBe(name);
  });

  it('is named by its number when nothing is known of the property', () => {
    const { text } = render([filterSection([item('Z/9')])]);

    expect(text).toContain('- Novo: Imóvel Z/9\n');
    expect(text).toContain(`${SITE}/auction/Z%2F9`);
  });

  const favorite = { kind: 'FAVORITE' } as const;
  const byFilter = (filterId: string) => ({ kind: 'FILTER', filterId }) as const;

  it.each([
    [
      'a favorite and a filter',
      [favorite, byFilter(FILTER)],
      'está nos seus favoritos; filtro "Natal casas"',
    ],
    [
      'two filters',
      [byFilter(FILTER), byFilter('f2')],
      'filtro "Natal casas"; filtro "Mossoró terrenos"',
    ],
    [
      'a favorite and two filters',
      [favorite, byFilter(FILTER), byFilter('f2')],
      'está nos seus favoritos; filtro "Natal casas"; filtro "Mossoró terrenos"',
    ],
  ])('BR-008-12, BR-008-19: names every way it is followed: %s', (_case, reasons, words) => {
    const { text } = render([filterSection([item('A1', { reasons })])], {
      filters: filtersOf([FILTER, 'Natal casas'], ['f2', 'Mossoró terrenos']),
    });

    expect(text).toContain(`\n  Você acompanha porque: ${words}\n`);
  });

  const at = new Date('2099-03-09T09:00:00.000Z');
  const change = (
    type: DigestItem['changes'][number]['type'],
    oldValue: string | boolean | null = null,
    newValue: string | boolean | null = null,
  ) => ({ type, field: 'x', oldValue, newValue, at });
  const changedText = (...changes: DigestItem['changes']) =>
    render([filterSection([item('A1', { kind: 'CHANGED', changes })])]).text;

  it('BR-008-18: the property, then each change in order, and no "Novo"', () => {
    const text = changedText(
      change('BECAME_UNAVAILABLE'),
      change('RETURNED'),
      change('STARTED_FINANCING'),
      change('STARTED_FGTS'),
    );

    expect(text).toContain(
      [
        '- Casa em Tirol, Natal/RN',
        '  Ficou indisponível',
        '  Voltou a ficar disponível',
        '  Passou a aceitar financiamento',
        '  Passou a aceitar FGTS',
        '  Você acompanha porque: filtro "Natal casas"',
      ].join('\n'),
    );
    expect(text).not.toContain('Novo');
  });

  it('BR-008-34, AR-17: a price drop in reais from the decimal strings', () => {
    expect(changedText(change('PRICE_DROPPED', '150000.00', '99999.90'))).toContain(
      '  Preço caiu de R$ 150.000,00 para R$ 99.999,90\n',
    );
  });

  const changedField = (field: string, oldValue: string | null, newValue: string | null) =>
    changedText({ ...change('MODALITY_OR_ROUND_CHANGED', oldValue, newValue), field });

  it.each(['rounds', 'currentRound'])(
    'a round change (%s), its labels read apart as they are stored',
    (field) => {
      expect(changedField(field, '1º Leilão|2º Leilão', 'Venda Direta')).toContain(
        '  Modalidade ou etapa mudou: de 1º Leilão / 2º Leilão para Venda Direta\n',
      );
    },
  );

  it.each([
    [PhaseModality.SFI_AUCTION, PhaseModality.OPEN_BIDDING, 'de Leilão SFI para Licitação Aberta'],
    [
      PhaseModality.OPEN_BIDDING,
      PhaseModality.DIRECT_ONLINE_SALES,
      'de Licitação Aberta para Venda Direta Online',
    ],
    [
      PhaseModality.DIRECT_ONLINE_SALES,
      PhaseModality.ONLINE_SALES,
      'de Venda Direta Online para Venda Online',
    ],
    [PhaseModality.ONLINE_SALES, PhaseModality.SFI_AUCTION, 'de Venda Online para Leilão SFI'],
  ])('BR-008-34: a change of modality from %s to %s is named', (from, to, words) => {
    const text = changedField('modality', from, to);

    expect(text).toContain(`  Modalidade ou etapa mudou: ${words}\n`);
    for (const stored of Object.values(PhaseModality)) expect(text).not.toContain(stored);
  });

  it('BR-008-34: with no modality before, or one with no name, says what it is now', () => {
    for (const before of [null, 'SOMETHING_ELSE', 'constructor']) {
      const text = changedField('modality', before, PhaseModality.ONLINE_SALES);

      expect(text).toContain('  Modalidade ou etapa mudou: agora é Venda Online\n');
      expect(text).not.toContain('mudou: de');
    }
  });

  it('BR-008-34: with no round before, says the round it is now', () => {
    expect(changedField('currentRound', null, '2º Leilão')).toContain(
      '  Modalidade ou etapa mudou: agora é 2º Leilão\n',
    );
  });

  it.each([
    ['modality', PhaseModality.ONLINE_SALES, 'SOMETHING_ELSE'],
    ['modality', null, null],
    ['rounds', '1º Leilão', ''],
  ])(
    'BR-008-34: a new %s with no name has no line, and the property is still told',
    (field, before, after) => {
      expect(changedField(field, before, after)).toContain(
        [
          '- Casa em Tirol, Natal/RN',
          '  Você acompanha porque: filtro "Natal casas"',
          `  ${SITE}/auction/A1`,
        ].join('\n'),
      );
    },
  );

  const before = '2099-04-01T13:00:00.000Z|open';
  const after = '2099-04-01T13:00:00.000Z|2099-04-15T13:30:00.000Z';

  it('BR-008-34, BR-003-23: the one new date, in Brasília time', () => {
    expect(changedText(change('NEW_DATE', before, after))).toContain(
      '- Casa em Tirol, Natal/RN\n  Nova data: 15/04/2099 10:30 (horário de Brasília)\n  Você',
    );
  });

  it('BR-008-34: one line for each new date', () => {
    const moved = '2099-05-01T13:00:00.000Z|2099-05-15T13:30:00.000Z';

    expect(changedText(change('NEW_DATE', after, moved))).toContain(
      [
        '  Nova data: 01/05/2099 10:00 (horário de Brasília)',
        '  Nova data: 15/05/2099 10:30 (horário de Brasília)',
        '  Você acompanha porque: filtro "Natal casas"',
      ].join('\n'),
    );
  });

  it('BR-008-34: with no date left to tell, says the date changed', () => {
    // No date at all any more, and a value that is no date: nothing is invented.
    for (const value of ['open', 'x', null]) {
      const text = changedText(change('NEW_DATE', before, value));

      expect(text).toContain('\n  Data alterada\n');
      expect(text).not.toContain('Nova data');
    }
  });

  it('keeps a filter name and Caixa’s text on one line, and reads no placeholder in them', () => {
    const { text } = render([filterSection([item('A1')])], {
      filters: filtersOf([FILTER, 'nome\nBR forged {link}\u202E']),
      properties: new Map([
        [
          'A1',
          facts({
            propertyType: null,
            title: 'Casa\r\nhttps://evil.example.test',
            city: null,
          }),
        ],
      ]),
    });

    expect(text).toContain('Novidades no filtro "nome BR forged {link}"');
    expect(text).toContain('- Novo: Casa https://evil.example.test, RN\n');
    expect(text).not.toContain('\u202E');
  });

  it('never writes a filter name or the Caixa’s text as markup', () => {
    const HOSTILE = '<img src=x onerror=alert(1)>"\'</h2>';
    const { html } = render(
      [filterSection([item('A1', { kind: 'CHANGED', changes: [change('RETURNED')] })], 2)],
      {
        filters: filtersOf([FILTER, HOSTILE]),
        properties: new Map([['A1', facts({ propertyType: HOSTILE, neighborhood: HOSTILE })]]),
      },
    );

    expect(html).not.toContain('<img');
    expect(elements(html, 'img')).toEqual([]);
    expect(lines(html, 'h2')).toEqual([`Novidades no filtro "${HOSTILE}"`]);
    expect(anchors(html)[0]?.[0]).toBe(`${HOSTILE} em ${HOSTILE}, Natal/RN`);
  });
});

describe('a whole message (fake data only, TS-27)', () => {
  const favorite: DigestItem['reasons'] = [{ kind: 'FAVORITE' }];
  const at = new Date('2099-03-09T09:00:00.000Z');
  const followed: DigestSection = {
    kind: 'FOLLOWED_CHANGES',
    items: [
      item('C3', {
        kind: 'CHANGED',
        reasons: favorite,
        changes: [
          {
            type: 'PRICE_DROPPED',
            field: 'currentMinimumPrice',
            oldValue: '200000.00',
            newValue: '180000.00',
            at,
          },
          {
            type: 'MODALITY_OR_ROUND_CHANGED',
            field: 'modality',
            oldValue: PhaseModality.SFI_AUCTION,
            newValue: PhaseModality.DIRECT_ONLINE_SALES,
            at,
          },
        ],
      }),
    ],
    total: 1,
  };
  const whole = () =>
    render([filterSection([item('A1'), item('B2')], 12), followed], {
      properties: new Map([
        ['A1', facts({ neighborhood: 'Lagoa Nova' })],
        ['B2', facts({ propertyType: 'Apartamento', neighborhood: 'Capim Macio' })],
        ['C3', facts({ neighborhood: 'Tirol' })],
      ]),
    });

  it('BR-008-27: reads as approved, from the heading to the footer', () => {
    const { subject, text } = whole();

    expect(subject).toBe('Seu resumo de imóveis de 09/03/2099');
    expect(text).toBe(
      `Seu resumo de imóveis de 09/03/2099

Novidades no filtro "Natal casas"

- Novo: Casa em Lagoa Nova, Natal/RN
  Você acompanha porque: filtro "Natal casas"
  ${SITE}/auction/A1

- Novo: Apartamento em Capim Macio, Natal/RN
  Você acompanha porque: filtro "Natal casas"
  ${SITE}/auction/B2

Mostrando 2 de 12. Ver todos: ${SEARCH}

Mudanças nos imóveis que você acompanha

- Casa em Tirol, Natal/RN
  Preço caiu de R$ 200.000,00 para R$ 180.000,00
  Modalidade ou etapa mudou: de Leilão SFI para Venda Direta Online
  Você acompanha porque: está nos seus favoritos
  ${SITE}/auction/C3

${FOOTER}
`,
    );
  });

  // Board E1, as markup: the sections between the heading and the footer.
  it('board E1: draws the sections as the frame does', () => {
    const { html } = whole();
    const RULE = 'border-bottom:1px solid #E3E8EF';
    const nameLink = (name: string, code: string) =>
      `<a class="e-link" href="${SITE}/auction/${code}" style="color:#1D3B63;text-decoration:underline;font-weight:600">${name}</a>`;
    const PILL =
      '<span class="e-pill" style="display:inline-block;padding:1px 8px;margin:0 6px 0 0;border-radius:999px;background:#E8EEF6;color:#1D3B63;font-size:13px;line-height:18px;font-weight:600">Novo</span>';
    const why = (words: string) =>
      `<p class="e-muted" style="margin:4px 0 0;font-size:13px;line-height:20px;color:#4A5A70">Você acompanha porque: ${words}</p>`;
    const changed = (words: string) =>
      `<p class="e-ink" style="margin:4px 0 0;font-size:15px;line-height:22px;font-weight:600;color:#0F1B2B">${words}</p>`;
    const row = (rule: string, content: string) =>
      `<tr><td class="e-rule" style="padding:14px 0;${rule};word-break:break-word"><p style="margin:0;font-size:16px;line-height:24px">${content}</td></tr>`;
    const list = (...rows: string[]) =>
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%">\n${rows.join('\n')}\n</table>`;
    const heading = (words: string) =>
      `<h2 class="e-section" style="margin:32px 0 0;padding:0 0 8px;font-size:18px;line-height:26px;font-weight:600;color:#0F1B2B;border-bottom:2px solid #1D3B63;word-break:break-word">${words}</h2>`;
    const byFilter = why('filtro &quot;Natal casas&quot;');

    const body = [
      heading('Novidades no filtro &quot;Natal casas&quot;'),
      list(
        row(RULE, `${PILL}${nameLink('Casa em Lagoa Nova, Natal/RN', 'A1')}</p>${byFilter}`),
        row(
          RULE,
          `${PILL}${nameLink('Apartamento em Capim Macio, Natal/RN', 'B2')}</p>${byFilter}`,
        ),
      ),
      `<p class="e-ink" style="margin:4px 0 0;font-size:15px;line-height:22px;font-weight:400;color:#0F1B2B;word-break:break-word">Mostrando 2 de 12. <a class="e-link" href="${SEARCH.replaceAll('&', '&amp;')}" style="color:#1D3B63;text-decoration:underline;font-weight:600">Ver todos</a></p>`,
      heading(FOLLOWED_HEADING),
      list(
        row(
          'border-bottom:0',
          `${nameLink('Casa em Tirol, Natal/RN', 'C3')}</p>${changed('Preço caiu de R$&nbsp;200.000,00 para R$&nbsp;180.000,00')}${changed('Modalidade ou etapa mudou: de Leilão SFI para Venda Direta Online')}${why('está nos seus favoritos')}`,
        ),
      ),
    ].join('\n');

    expect(html).toContain(`</h1>\n${body}\n<div class="e-rule"`);
  });

  it('asks for the dark colours and draws no image or hidden text', () => {
    const { html } = whole();

    expect(html).toContain('@media (prefers-color-scheme:dark)');
    expect(elements(html, 'img')).toEqual([]);
    expect(html).not.toMatch(/display:\s*none|max-height:\s*0/);
  });
});
