// SPEC-008 BR-008-12, BR-008-16, BR-008-18, BR-008-19, BR-008-27, BR-008-34 (#8): the plain-text
// digest. The approved wording is asserted as written (owner, 2026-12-25), never read back from the
// text file.
import { describe, expect, it } from 'vitest';
import { PhaseModality } from '../../../auctions/domain/modality.js';
import { DIGEST_TEXT } from '../../../email/email-text.js';
import { composeDigest, type DigestItem, type DigestSection } from '../../domain/digest.js';
import { DIGEST_SEE_ALL_PATHS, type DigestMessageInput, renderDigest } from './digest.template.js';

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

    expect(subject).toBe('Seu resumo de imóveis de 09/03/2099');
    expect(text.split('\n')[0]).toBe('Seu resumo de imóveis de 09/03/2099');
  });

  it('BR-008-12: ends with why it was received and the preferences and unsubscribe links', () => {
    const { text } = render([filterSection([item('A1')])]);

    expect(text.endsWith(`\n\n${FOOTER}`)).toBe(true);
  });

  it('BR-008-12: carries the one-click address for the header, never in the body', () => {
    const { text, unsubscribeUrl } = render([filterSection([item('A1')])]);

    expect(unsubscribeUrl).toBe(`${SITE}/api/unsubscribe/token-ficticio`);
    expect(text).not.toContain('/api/unsubscribe/');
  });

  it('with no section (0 items), holds no property and no section heading', () => {
    const { text } = render(sectionsOf(0));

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
    const { text } = render(sectionsOf(total));
    const more = `Mostrando ${shown} de ${total}. Ver todos: ${SITE}/saved-filters`;

    expect(links(text)).toHaveLength(shown);
    expect(text.includes(more)).toBe(total > shown);
    expect(text.includes('Mostrando')).toBe(total > shown);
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

    expect(render([followed]).text).toContain(`Mostrando 1 de 2. Ver todos: ${SITE}/favorites`);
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
});

describe('an item', () => {
  it('BR-008-16: a new one is labelled on its own line, then why and the link', () => {
    const { text } = render([filterSection([item('A1')])]);

    expect(text).toContain(
      [
        '- Novo: Casa em Natal, NATAL/RN',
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

  it('is named by its code when the property has no title or place', () => {
    const { text } = render([filterSection([item('Z/9')])]);

    expect(text).toContain('- Novo: Z/9\n');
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
      filterNames: new Map([
        [FILTER, 'Natal casas'],
        ['f2', 'Mossoró terrenos'],
      ]),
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
        '- Casa em Natal, NATAL/RN',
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
          '- Casa em Natal, NATAL/RN',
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
      '- Casa em Natal, NATAL/RN\n  Nova data: 15/04/2099 10:30 (horário de Brasília)\n  Você',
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
      filterNames: new Map([[FILTER, 'nome\nBR forged {link}\u202E']]),
      properties: new Map([
        ['A1', { title: 'Casa\r\nhttps://evil.example.test', city: null, state: 'RN' }],
      ]),
    });

    expect(text).toContain('Novidades no filtro "nome BR forged {link}"');
    expect(text).toContain('- Novo: Casa https://evil.example.test, RN\n');
    expect(text).not.toContain('\u202E');
  });
});

describe('a whole message (fake data only, TS-27)', () => {
  it('BR-008-27: reads as approved, from the heading to the footer', () => {
    const favorite: DigestItem['reasons'] = [{ kind: 'FAVORITE' }];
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
              at: new Date('2099-03-09T09:00:00.000Z'),
            },
            {
              type: 'MODALITY_OR_ROUND_CHANGED',
              field: 'modality',
              oldValue: PhaseModality.SFI_AUCTION,
              newValue: PhaseModality.DIRECT_ONLINE_SALES,
              at: new Date('2099-03-09T09:00:00.000Z'),
            },
          ],
        }),
      ],
      total: 1,
    };
    const { subject, text } = render([filterSection([item('A1'), item('B2')], 12), followed], {
      properties: new Map([
        ['A1', { title: 'Casa em Lagoa Nova', city: 'Natal', state: 'RN' }],
        ['B2', { title: 'Apartamento em Capim Macio', city: 'Natal', state: 'RN' }],
        ['C3', { title: 'Casa em Tirol', city: 'Natal', state: 'RN' }],
      ]),
    });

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

Mostrando 2 de 12. Ver todos: ${SITE}/saved-filters

Mudanças nos imóveis que você acompanha

- Casa em Tirol, Natal/RN
  Preço caiu de R$ 200.000,00 para R$ 180.000,00
  Modalidade ou etapa mudou: de Leilão SFI para Venda Direta Online
  Você acompanha porque: está nos seus favoritos
  ${SITE}/auction/C3

${FOOTER}`,
    );
  });
});
