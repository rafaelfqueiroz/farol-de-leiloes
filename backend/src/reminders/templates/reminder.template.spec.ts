// SPEC-007 BR-007-21, SPEC-008 part L (board E2, wording E10): the reminder e-mail, both parts.
// BR-003-18, BR-003-23: pt-BR, and dates in Brasília time whatever zone the server runs in: this
// spec runs under several host zones (vitest.config.mts, `tz-*` projects, TS-11). Fake values only
// (TS-27).
import { parse } from 'parse5';
import { describe, expect, it } from 'vitest';
import { attributeOf, elementsOf, hasClass, textOf } from '../../common/html/html-tree.js';
import { renderEmail } from '../../email/layout/render-email.js';
import { getReminderEmail, type ReminderEmailPayload } from './reminder.template.js';

const SITE = 'https://farol.example.test';
const CODE = '0000000000001';
const PROPERTY_URL = `${SITE}/auction/${CODE}`;
const PREFERENCES_URL = `${SITE}/profile/notifications`;
const UNSUBSCRIBE_URL = `${SITE}/avisos/cancelar#exemplo`;
const UNSUBSCRIBE = 'Não quero mais receber lembretes por e-mail';
const SUPPORT_LINE =
  'Este é um e-mail automático, por favor não responda. Para falar com o suporte, escreva para suporte@farol.example.test.';
const WHY = 'Você recebeu este e-mail porque configurou um lembrete no Farol dos Leilões.';

const payload = (overrides: Partial<ReminderEmailPayload> = {}): ReminderEmailPayload => ({
  userName: 'Ana',
  addressConfirmed: true,
  property: {
    code: CODE,
    title: 'Titulo ficticio da Caixa',
    propertyType: 'Casa',
    address: { neighborhood: 'Lagoa Nova', city: 'Natal', state: 'RN' },
  },
  round: { label: '2º Leilão', dateAt: new Date('2027-02-10T13:00:00.000Z') },
  propertyUrl: PROPERTY_URL,
  preferencesUrl: PREFERENCES_URL,
  unsubscribeUrl: UNSUBSCRIBE_URL,
  supportAddress: 'suporte@farol.example.test',
  description: 'Visitar o imóvel antes.',
  sendAt: new Date('2027-02-09T13:00:00.000Z'), // 10h00 in Brasília
  ...overrides,
});

const render = (overrides: Partial<ReminderEmailPayload> = {}) =>
  renderEmail(getReminderEmail(payload(overrides)), SITE);

const elements = (html: string) => elementsOf(parse(html));
/** The heading, paragraphs and links of an html body, in document order. */
const lines = (html: string) =>
  elements(html)
    .filter((element) => ['h1', 'p'].includes(element.tagName))
    .map((element) => textOf(element));
const boxes = (html: string) =>
  elements(html)
    .filter((element) => hasClass(element, 'e-box'))
    .map((element) => textOf(element));
const links = (html: string) =>
  elements(html)
    .filter((element) => element.tagName === 'a')
    .map((element) => [textOf(element), attributeOf(element, 'href')]);

describe('getReminderEmail (board E2)', () => {
  it('has the approved subject', () => {
    expect(render().subject).toBe(`Lembrete: leilão ${CODE} - Farol dos Leilões`);
  });

  it('says exactly this in the html: the greeting, the property card, the note and the footer', () => {
    const { html } = render();

    expect(lines(html)).toEqual([
      'Lembrete de leilão',
      'Olá, Ana.',
      'Este é um lembrete sobre um leilão que você marcou para acompanhar:',
      'Casa em Lagoa Nova, Natal/RN',
      `Código: ${CODE}`,
      '2º Leilão: 10/02/2027 10:00 (horário de Brasília)',
      WHY,
      'Ajustar preferências',
      UNSUBSCRIBE,
      SUPPORT_LINE,
    ]);
    expect(boxes(html)).toEqual([
      `Casa em Lagoa Nova, Natal/RNCódigo: ${CODE}2º Leilão: 10/02/2027 10:00 (horário de Brasília)`,
      'Sua anotação:Visitar o imóvel antes.',
    ]);
    expect(links(html)).toEqual([
      ['Ver detalhes do leilão', PROPERTY_URL],
      ['Ajustar preferências', PREFERENCES_URL],
      [UNSUBSCRIBE, UNSUBSCRIBE_URL],
    ]);
    expect(html).toContain('Olá, <strong>Ana</strong>.');
    expect(html).toContain('<strong>2º Leilão:</strong> 10/02/2027');
    expect(html).toContain('<strong>Sua anotação:</strong><br>Visitar o imóvel antes.');
  });

  it('says exactly this in the text', () => {
    expect(render().text).toBe(
      [
        'Lembrete de leilão',
        '',
        'Olá, Ana.',
        '',
        'Este é um lembrete sobre um leilão que você marcou para acompanhar:',
        '',
        'Casa em Lagoa Nova, Natal/RN',
        `Código: ${CODE}`,
        '2º Leilão: 10/02/2027 10:00 (horário de Brasília)',
        '',
        'Sua anotação: Visitar o imóvel antes.',
        '',
        `Ver detalhes do leilão: ${PROPERTY_URL}`,
        '',
        WHY,
        `Ajustar preferências: ${PREFERENCES_URL}`,
        `${UNSUBSCRIBE}: ${UNSUBSCRIBE_URL}`,
        SUPPORT_LINE,
        '',
      ].join('\n'),
    );
  });

  it('shows the date of the round in Brasília time, not the day of the server', () => {
    // 23:30 on 10/02/2027 in Brasília is already 11/02 in UTC and in Tokyo.
    const { html, text } = render({
      round: { label: '2º Leilão', dateAt: new Date('2027-02-11T02:30:00.000Z') },
    });

    for (const part of [html, text]) {
      expect(part).toContain('10/02/2027 23:30 (horário de Brasília)');
      expect(part).not.toContain('11/02/2027');
    }
  });

  it('BR-007-21: shows the date of the property, not the time the reminder is sent', () => {
    const { html, text } = render();

    expect(`${html}${text}`).not.toContain('Lembrete para:');
    expect(`${html}${text}`).not.toContain('09/02/2027');
  });

  it('a fixed-time reminder (no round, no date) shows its own time in Brasília time', () => {
    const { html, text } = render({ round: null });

    expect(html).toContain(
      '<strong>Lembrete para:</strong> 09/02/2027 10:00 (horário de Brasília)',
    );
    expect(text).toContain('\nLembrete para: 09/02/2027 10:00 (horário de Brasília)\n');
  });

  it('has no "Local:" line, also for a property with no city', () => {
    for (const address of [{ neighborhood: 'Lagoa Nova', city: 'Natal', state: 'RN' }, null]) {
      const { html, text } = render({ property: { ...payload().property, address } });

      expect(`${html}${text}`).not.toMatch(/Local:|Local não informado/);
    }
    expect(boxes(render({ property: { code: CODE } }).html)[0]).toContain(`Imóvel ${CODE}`);
  });

  it('has no note box without a note', () => {
    for (const description of [null, '']) {
      const { html, text } = render({ description });

      expect(boxes(html)).toHaveLength(1);
      expect(`${html}${text}`).not.toContain('Sua anotação');
    }
  });

  it('has no line to stop the reminders when there is no link for it', () => {
    const { html, text } = render({ unsubscribeUrl: undefined });

    expect(`${html}${text}`).not.toContain(UNSUBSCRIBE);
    expect(links(html)).toEqual([
      ['Ver detalhes do leilão', PROPERTY_URL],
      ['Ajustar preferências', PREFERENCES_URL],
    ]);
    expect(text).toContain(`Ajustar preferências: ${PREFERENCES_URL}\n${SUPPORT_LINE}\n`);
  });

  it('greets without the name an address that is not confirmed', () => {
    const { html, text } = render({ userName: 'Fulana', addressConfirmed: false });

    expect(lines(html)[1]).toBe('Olá.');
    expect(text.split('\n')[2]).toBe('Olá.');
    expect(`${html}${text}`).not.toContain('Fulana');
  });

  it('#137, #144: shows what a person or the Caixa wrote (name, property, note) as literal text', () => {
    const { html, text, subject } = render({
      userName: '<b>Fulana</b>',
      property: {
        code: 'A-<i>1</i>\r\nBcc: forjado',
        propertyType: '<script>alert(1)</script>Casa',
        address: { neighborhood: 'Cam<u>pinas</u>', city: 'S&P', state: 'R"N' },
      },
      round: { label: '<em>2º</em>\nLeilão', dateAt: new Date('2027-02-10T13:00:00.000Z') },
      description: 'Dar o <a href="https://phishing.example.test">lance</a>\'\r\nsegunda linha',
    });

    for (const markup of ['<script>', '<b>', '<i>', '<u>', '<em>', 'href="https://phishing']) {
      expect(html).not.toContain(markup);
    }
    expect(html).toContain('<strong>&lt;b&gt;Fulana&lt;/b&gt;</strong>');
    expect(html).toContain('S&amp;P/R&quot;N');
    expect(html).toContain('lance&lt;/a&gt;&#39;<br>segunda linha');
    expect(subject).not.toContain('\n');
    expect(text.split('\n').filter((line) => line.startsWith('Bcc:'))).toEqual([]);
    // The note keeps its own line breaks.
    expect(text).toContain("lance</a>'\nsegunda linha\n");
  });

  it('cannot link to anywhere but the site', () => {
    for (const foreign of [
      { propertyUrl: 'https://phishing.example.test/auction/1' },
      { preferencesUrl: 'javascript:alert(1)' },
      { unsubscribeUrl: 'https://phishing.example.test/avisos/cancelar#t' },
    ]) {
      expect(() => render(foreign)).toThrow('not a page of the site');
    }
  });
});
