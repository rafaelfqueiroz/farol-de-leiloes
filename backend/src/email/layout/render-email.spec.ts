// SPEC-008 part L, BR-008-34: one message, two renderers. The HTML and the plain-text part are made
// from the same list of blocks, every value is escaped or held to one line in one place, and the
// document is what mail programs take (tables, inline styles, no image, script or web font).
// Invented words only: the approved wording is pinned by each template's own spec.
import { parse } from 'parse5';
import { describe, expect, it } from 'vitest';
import { attributeOf, elementsOf, type HtmlElement, textOf } from '../../common/html/html-tree.js';
import type { EmailContent } from './blocks.js';
import { EMAIL_COLOURS } from './colours.js';
import { renderEmail } from './render-email.js';

const SITE = 'https://farol.example.test';
const LINK = `${SITE}/pagina-ficticia`;

/** One of every block, with a word of its own in each place a word goes. */
const EVERY_BLOCK: EmailContent = {
  subject: 'Assunto de teste',
  heading: 'Titulo de teste',
  blocks: [
    { type: 'paragraph', text: 'Paragrafo um' },
    {
      type: 'fields',
      fields: [
        { label: 'Rotulo um:', value: 'Valor um' },
        { label: 'Rotulo dois:', value: 'Valor dois' },
      ],
    },
    { type: 'box', intro: 'Antes da caixa:', text: 'Dentro da caixa' },
    { type: 'button', label: 'Botao com rotulo', url: `${LINK}-1`, textForm: 'labelled' },
    { type: 'paragraph', text: 'Antes do link:' },
    { type: 'button', label: 'Botao sem rotulo no texto', url: `${LINK}-2`, textForm: 'url' },
    { type: 'copy-link', intro: 'Copie o endereco:', url: `${LINK}-2` },
    { type: 'deadline', text: 'Prazo de teste' },
    {
      type: 'property-card',
      name: 'Nome do imovel',
      details: [{ label: 'Detalhe:', value: 'Valor do detalhe' }],
    },
    { type: 'box', label: 'Rotulo dentro:', text: 'Texto da nota' },
    { type: 'section', title: 'Secao de teste' },
    {
      type: 'property-item',
      badge: 'Selo',
      name: 'Primeiro item',
      url: `${LINK}-4`,
      changes: [],
      reason: 'Motivo um',
    },
    {
      type: 'property-item',
      name: 'Segundo item',
      url: `${LINK}-5`,
      changes: ['Mudanca um', 'Mudanca dois'],
      reason: 'Motivo dois',
    },
    { type: 'showing', text: 'Mostrando dois.', link: { label: 'Ver o resto', url: `${LINK}-6` } },
  ],
  footer: ['Rodape um', { label: 'Ligacao do rodape', url: `${LINK}-3` }, 'Rodape dois'],
};

const render = (content: Partial<EmailContent> = {}) =>
  renderEmail({ ...EVERY_BLOCK, ...content }, SITE);

const elements = (html: string) => elementsOf(parse(html));
const tagged = (html: string, tag: string) =>
  elements(html).filter((element) => element.tagName === tag);
const bodyText = (html: string) => textOf(tagged(html, 'body')[0] as HtmlElement);

/** `property: value` pairs of an element's inline style. */
function styleOf(element: HtmlElement): Map<string, string> {
  return new Map(
    (attributeOf(element, 'style') ?? '')
      .split(';')
      .filter(Boolean)
      .map((declaration) => {
        const at = declaration.indexOf(':');
        return [declaration.slice(0, at).trim(), declaration.slice(at + 1).trim()];
      }),
  );
}

describe('the plain-text part', () => {
  it('says the blocks in order, as the boards write them', () => {
    expect(render().text).toBe(
      [
        'Titulo de teste',
        '',
        'Paragrafo um',
        '',
        'Rotulo um: Valor um',
        'Rotulo dois: Valor dois',
        '',
        'Antes da caixa:',
        'Dentro da caixa',
        '',
        `Botao com rotulo: ${LINK}-1`,
        '',
        'Antes do link:',
        `${LINK}-2`,
        '',
        'Prazo de teste',
        '',
        'Nome do imovel',
        'Detalhe: Valor do detalhe',
        '',
        'Rotulo dentro: Texto da nota',
        '',
        'Secao de teste',
        '',
        '- Selo: Primeiro item',
        '  Motivo um',
        `  ${LINK}-4`,
        '',
        '- Segundo item',
        '  Mudanca um',
        '  Mudanca dois',
        '  Motivo dois',
        `  ${LINK}-5`,
        '',
        `Mostrando dois. Ver o resto: ${LINK}-6`,
        '',
        'Rodape um',
        `Ligacao do rodape: ${LINK}-3`,
        'Rodape dois',
        '',
      ].join('\n'),
    );
  });

  it('leaves out a block marked for the html, and the html one marked for the text', () => {
    const { html, text } = render({
      blocks: [
        { type: 'paragraph', text: 'So no html', only: 'html' },
        { type: 'paragraph', text: 'So no texto', only: 'text' },
      ],
    });
    expect(text).toContain('So no texto');
    expect(text).not.toContain('So no html');
    expect(bodyText(html)).toContain('So no html');
    expect(bodyText(html)).not.toContain('So no texto');
  });

  it('differs from the html only where the boards draw it: the brand, a button label, the link to copy', () => {
    const { html, text } = render();
    const shared = [
      'Titulo de teste',
      'Paragrafo um',
      'Rotulo um:',
      'Valor um',
      'Antes da caixa:',
      'Dentro da caixa',
      'Botao com rotulo',
      'Antes do link:',
      'Prazo de teste',
      'Nome do imovel',
      'Detalhe:',
      'Valor do detalhe',
      'Rotulo dentro:',
      'Texto da nota',
      'Secao de teste',
      'Selo',
      'Primeiro item',
      'Motivo um',
      'Segundo item',
      'Mudanca um',
      'Mudanca dois',
      'Mostrando dois.',
      'Ver o resto',
      'Rodape um',
      'Ligacao do rodape',
      'Rodape dois',
    ];
    for (const words of shared) {
      expect(bodyText(html)).toContain(words);
      expect(text).toContain(words);
    }
    for (const htmlOnly of ['Farol', 'Botao sem rotulo no texto', 'Copie o endereco:']) {
      expect(bodyText(html)).toContain(htmlOnly);
      expect(text).not.toContain(htmlOnly);
    }
  });
});

describe('the html part', () => {
  const { html } = render();

  it('is a pt-BR UTF-8 document whose title is the subject', () => {
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="pt-BR">');
    expect(html).toContain('<meta charset="utf-8">');
    expect(textOf(tagged(html, 'title')[0] as HtmlElement)).toBe('Assunto de teste');
  });

  it('has no image, script, linked or downloaded file, web font or hidden text', () => {
    for (const tag of ['img', 'script', 'link', 'iframe', 'object', 'video', 'form', 'svg']) {
      expect(tagged(html, tag)).toEqual([]);
    }
    expect(html).not.toMatch(/@import|@font-face|url\(|fonts\.googleapis|Inter\b/);
    expect(html).not.toMatch(/display:\s*none|visibility:\s*hidden|opacity:\s*0|max-height:\s*0/);
    expect(tagged(html, 'table').length).toBeGreaterThan(0); // and it is not simply empty
  });

  it('is one column of at most 600 px in presentation tables', () => {
    for (const table of tagged(html, 'table')) {
      expect(attributeOf(table, 'role')).toBe('presentation');
    }
    expect(html).toContain('max-width:600px');
    // Outlook on Windows ignores max-width: a fixed column only it reads.
    expect(html).toContain('<!--[if mso]><table role="presentation" width="600"');
  });

  it('has no text under 13 px and a button 44 px high', () => {
    for (const element of elements(html)) {
      const size = styleOf(element).get('font-size');
      if (size !== undefined) expect(parseInt(size, 10)).toBeGreaterThanOrEqual(13);
    }
    // A footer link is a phrase in the text of the footer, not a button.
    const buttons = tagged(html, 'a').filter(
      (anchor) => attributeOf(anchor, 'class') === 'e-button-text',
    );
    expect(buttons).toHaveLength(2);
    for (const anchor of buttons) {
      const style = styleOf(anchor);
      expect(style.get('padding')).toBe('12px 20px');
      expect(style.get('line-height')).toBe('20px');
      expect(style.get('display')).toBe('inline-block');
    }
  });

  it('asks for both colour schemes and keeps one style block, for the dark one', () => {
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain('<meta name="supported-color-schemes" content="light dark">');
    expect(tagged(html, 'style')).toHaveLength(1);
    expect(textOf(tagged(html, 'style')[0] as HtmlElement)).toContain(
      '@media (prefers-color-scheme:dark)',
    );
  });

  it('gives every light colour its dark one, by class', () => {
    const css = textOf(tagged(html, 'style')[0] as HtmlElement);
    const dark = new Map(
      [...css.matchAll(/\.([\w-]+)\{([^}]*)\}/g)].map(([, name = '', body = '']) => [
        name,
        new Map(
          body
            .split(';')
            .filter(Boolean)
            .map(
              (declaration) => declaration.replace('!important', '').split(':') as [string, string],
            ),
        ),
      ]),
    );
    const darkPropertyOf: Record<string, string> = {
      color: 'color',
      background: 'background-color',
      border: 'border-color',
      'border-top': 'border-color',
      'border-bottom': 'border-color',
    };
    const colours = Object.values(EMAIL_COLOURS);
    let checked = 0;
    for (const element of elements(html)) {
      const classes = (attributeOf(element, 'class') ?? '').split(' ').filter(Boolean);
      for (const [property, value] of styleOf(element)) {
        const hex = /#[0-9A-F]{6}/.exec(value)?.[0];
        if (hex === undefined) continue;
        const wanted = colours.filter((colour) => colour.light === hex).map((c) => c.dark);
        expect(wanted, `${hex} is a colour of the design`).not.toEqual([]);
        const applied = classes
          .map((name) => dark.get(name)?.get(darkPropertyOf[property] ?? ''))
          .filter((found) => found !== undefined);
        expect(
          applied.some((found) => wanted.includes(found as (typeof wanted)[number])),
          `<${element.tagName} class="${classes.join(' ')}"> ${property}:${hex}`,
        ).toBe(true);
        checked += 1;
      }
      const bgcolor = attributeOf(element, 'bgcolor');
      if (bgcolor !== undefined) expect(styleOf(element).get('background')).toBe(bgcolor);
    }
    expect(checked).toBeGreaterThan(15);
  });

  it('colours the heading of an alert red, and any other in ink', () => {
    const colourOf = (content: Partial<EmailContent>) =>
      styleOf(tagged(render(content).html, 'h1')[0] as HtmlElement).get('color');
    expect(colourOf({})).toBe(EMAIL_COLOURS.ink.light);
    expect(colourOf({ tone: 'alert' })).toBe(EMAIL_COLOURS.error.light);
  });

  it('draws a box with no sentence before it, and no footer rule for a message without a footer', () => {
    const bare = render({ blocks: [{ type: 'box', text: 'Sozinha' }], footer: [] });
    expect(bare.html).toContain('>Sozinha</td>');
    expect(tagged(bare.html, 'p')).toEqual([]);
    expect(tagged(bare.html, 'div')).toEqual([]);
    expect(bare.text).toBe('Titulo de teste\n\nSozinha\n');
  });

  it('links the button to the address it was given', () => {
    expect(tagged(html, 'a').map((anchor) => attributeOf(anchor, 'href'))).toEqual([
      `${LINK}-1`,
      `${LINK}-2`,
      `${LINK}-4`,
      `${LINK}-5`,
      `${LINK}-6`,
      `${LINK}-3`,
    ]);
  });
});

describe('what a value can do', () => {
  const HOSTILE = '<img src=x onerror=alert(1)>"\'&\r\nBcc: forjado\u202E</td>';
  const ONE_LINE = '<img src=x onerror=alert(1)>"\'& Bcc: forjado </td>';
  const hostile: EmailContent = {
    subject: HOSTILE,
    heading: HOSTILE,
    blocks: [
      { type: 'paragraph', text: HOSTILE },
      { type: 'paragraph', text: '{nome}', strong: { nome: HOSTILE } },
      { type: 'fields', fields: [{ label: HOSTILE, value: HOSTILE }] },
      { type: 'box', intro: HOSTILE, text: HOSTILE },
      { type: 'button', label: HOSTILE, url: LINK, textForm: 'labelled' },
      { type: 'copy-link', intro: HOSTILE, url: LINK },
      { type: 'deadline', text: HOSTILE },
      { type: 'property-card', name: HOSTILE, details: [{ label: HOSTILE, value: HOSTILE }] },
      { type: 'box', label: HOSTILE, text: HOSTILE },
      { type: 'section', title: HOSTILE },
      {
        type: 'property-item',
        badge: HOSTILE,
        name: HOSTILE,
        url: LINK,
        changes: [HOSTILE],
        reason: HOSTILE,
      },
      { type: 'showing', text: HOSTILE, link: { label: HOSTILE, url: LINK } },
    ],
    footer: [HOSTILE, { label: HOSTILE, url: LINK }],
  };

  it('is never markup', () => {
    const { html } = renderEmail(hostile, SITE);
    expect(tagged(html, 'img')).toEqual([]);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('onerror=alert(1)>');
    // title, h1, paragraph, bold value, label, value, intro, box, button, copy intro, deadline,
    // the card's name, label and value, the label inside a box and its text, footer line and link,
    // the section's title, the item's badge, name, change and reason, the showing line and its link.
    expect(html.split('&lt;img').length - 1).toBe(25);
  });

  it('is one line everywhere, so it forges no line of the message', () => {
    const { subject, text, html } = renderEmail(hostile, SITE);
    expect(subject).toBe(ONE_LINE);
    expect(text).not.toContain('\r');
    expect(text).not.toContain('\u202E');
    expect(text.split('\n').filter((line) => line.startsWith('Bcc:'))).toEqual([]);
    expect(html).not.toContain('\u202E');
  });

  it('keeps the line breaks of a box that asks for them, and still escapes it', () => {
    const { html, text } = render({
      blocks: [{ type: 'box', text: 'Linha um\r\nLinha <b>dois</b>\rtres', keepLineBreaks: true }],
    });
    expect(text).toContain('Linha um\nLinha <b>dois</b>\ntres');
    expect(html).toContain('Linha um<br>Linha &lt;b&gt;dois&lt;/b&gt;<br>tres');
  });

  it.each([
    ['button', { type: 'button', label: 'x', url: 'https://evil.example', textForm: 'url' }],
    ['link to copy', { type: 'copy-link', intro: 'x', url: 'javascript:alert(1)' }],
  ] as const)('cannot send a %s anywhere but to the site', (_what, block) => {
    expect(() => render({ blocks: [block] })).toThrow('not a page of the site');
  });

  it.each([
    [
      'property',
      {
        type: 'property-item',
        name: 'x',
        url: 'https://evil.example',
        changes: [],
        reason: 'x',
      },
    ],
    [
      'link to the rest of a section',
      { type: 'showing', text: 'x', link: { label: 'x', url: 'https://evil.example' } },
    ],
  ] as const)('cannot send a %s anywhere but to the site', (_what, block) => {
    expect(() => render({ blocks: [block] })).toThrow('not a page of the site');
  });

  it('cannot send a footer link anywhere but to the site', () => {
    expect(() => render({ footer: [{ label: 'x', url: 'https://evil.example' }] })).toThrow(
      'not a page of the site',
    );
  });

  it('does not render a foreign link in a part that would leave it out', () => {
    expect(() =>
      render({
        blocks: [{ type: 'copy-link', intro: 'x', url: 'https://evil.example', only: 'html' }],
      }),
    ).toThrow();
  });
});

// The forms boards E3 and E6 to E8 draw.
describe('a value in bold inside a sentence', () => {
  const sentence = (value: string) =>
    render({
      blocks: [{ type: 'paragraph', text: 'Antes {valor}, depois.', strong: { valor: value } }],
    });

  it('is bold in the html and plain in the text', () => {
    const { html, text } = sentence('Fulana');
    expect(html).toContain('>Antes <strong>Fulana</strong>, depois.</p>');
    expect(text).toContain('\n\nAntes Fulana, depois.\n\n');
  });

  it('is escaped, held to one line and never read as a placeholder', () => {
    const { html, text } = sentence('<b>x</b>\r\nBcc: {valor}');
    expect(html).toContain(
      '>Antes <strong>&lt;b&gt;x&lt;/b&gt; Bcc: {valor}</strong>, depois.</p>',
    );
    expect(text).toContain('\n\nAntes <b>x</b> Bcc: {valor}, depois.\n\n');
  });

  it('leaves a placeholder that has no value as written', () => {
    const { html, text } = render({ blocks: [{ type: 'paragraph', text: 'Antes {outro}.' }] });
    expect(html).toContain('>Antes {outro}.</p>');
    expect(text).toContain('Antes {outro}.');
  });
});

describe('a block attached to the one before it', () => {
  it('goes on the next line in the text, and stays a block of its own in the html', () => {
    const { html, text } = render({
      blocks: [
        { type: 'paragraph', text: 'Primeira' },
        {
          type: 'fields',
          fields: [{ label: 'So texto:', value: 'um' }],
          only: 'text',
          attached: true,
        },
        { type: 'fields', fields: [{ label: 'Ambos:', value: 'dois' }], attached: true },
      ],
      footer: [],
    });
    expect(text).toBe('Titulo de teste\n\nPrimeira\nSo texto: um\nAmbos: dois\n');
    expect(bodyText(html)).not.toContain('So texto:');
    expect(html).toContain('<strong>Ambos:</strong> dois</p>');
  });
});

describe('a bold label above a box', () => {
  it('is bold in the html, 8 px above the box, and the line above it in the text', () => {
    const { html, text } = render({
      blocks: [{ type: 'box', intro: 'Rotulo:', strongIntro: true, text: 'Dentro' }],
      footer: [],
    });
    expect(html).toContain('><strong>Rotulo:</strong></p>\n<table');
    expect(html).toContain('border-collapse:separate;margin:8px 0 0;width:100%');
    expect(text).toBe('Titulo de teste\n\nRotulo:\nDentro\n');
  });
});

describe('a paragraph after the link to copy', () => {
  it('has 16 px above it, and any other has 12 px', () => {
    const { html } = render({
      blocks: [
        { type: 'copy-link', intro: 'Copie:', url: LINK },
        { type: 'paragraph', text: 'Depois do link' },
        { type: 'paragraph', text: 'Depois do paragrafo' },
      ],
    });
    const above = (words: string) =>
      styleOf(tagged(html, 'p').find((element) => textOf(element) === words) as HtmlElement).get(
        'margin',
      );
    expect(above('Depois do link')).toBe('16px 0 0');
    expect(above('Depois do paragrafo')).toBe('12px 0 0');
  });
});

// A name, a subject or a protocol with no space in it must not widen the message.
describe('a word longer than the column', () => {
  it('breaks, in every paragraph that can hold a value', () => {
    const long = 'a'.repeat(200);
    const { html } = render({
      blocks: [
        { type: 'paragraph', text: '{nome}', strong: { nome: long } },
        { type: 'fields', fields: [{ label: 'Rotulo:', value: long }] },
      ],
    });
    const paragraphs = tagged(html, 'p');
    expect(paragraphs.length).toBeGreaterThanOrEqual(2);
    for (const paragraph of paragraphs) {
      expect(styleOf(paragraph).get('word-break')).toBe('break-word');
    }
  });
});

// The plain-text version quotes the person's message the way mail programs quote text.
describe('a quoted box', () => {
  const rendered = (text: string, quoted: boolean) =>
    renderEmail(
      {
        subject: 'Assunto ficticio',
        heading: 'Titulo ficticio',
        blocks: [{ type: 'box', intro: 'Mensagem:', text, keepLineBreaks: true, quoted }],
        footer: ['Rodape ficticio'],
      },
      'https://farol.example.test',
    );
  const textOf = (text: string) => rendered(text, true).text;

  it('starts every line of its text with "> " in the text part, empty lines included', () => {
    expect(textOf('um\n\ntres')).toBe(
      'Titulo ficticio\n\nMensagem:\n> um\n> \n> tres\n\nRodape ficticio\n',
    );
  });

  it.each([
    ['line feed', '\n', '\n'],
    ['carriage return and line feed', '\r\n', '\n'],
    ['carriage return', '\r', '\n'],
    ['line separator', '\u2028', '\u2028'],
    ['paragraph separator', '\u2029', '\u2029'],
    ['next line', '\u0085', '\u0085'],
    ['vertical tab', '\v', '\v'],
    ['form feed', '\f', '\f'],
  ])('marks the line after a %s, which stays in the text', (_name, typed, kept) => {
    expect(textOf(`um${typed}dois`)).toContain(`\n> um${kept}> dois\n`);
    expect(textOf(`um${typed}${typed}tres`)).toContain(`\n> um${kept}> ${kept}> tres\n`);
  });

  it('leaves the html as it is without the quote', () => {
    const message = 'um\r\ndois\u2028tres\u0085quatro\vcinco\fseis\n\nsete';

    expect(rendered(message, true).html).toBe(rendered(message, false).html);
    expect(rendered(message, false).text).not.toContain('> ');
  });
});

// Board E2: the property of a reminder, one grey box with the name over its details.
describe('the property card', () => {
  const { html, text } = render({
    blocks: [
      {
        type: 'property-card',
        name: 'Nome do imovel',
        details: [
          { label: 'Codigo:', value: '0001' },
          { label: 'Etapa:', value: 'amanha' },
        ],
      },
    ],
    footer: [],
  });
  const lines = tagged(html, 'p');

  it('is one box 16 px under what precedes it: the name larger, then each detail 4 px apart', () => {
    expect(html).toContain('border-collapse:separate;margin:16px 0 0;width:100%');
    expect(html.match(/class="e-box"/g)).toHaveLength(1);
    expect(
      lines.map((line) => ({
        words: textOf(line),
        margin: styleOf(line).get('margin'),
        size: styleOf(line).get('font-size'),
        weight: styleOf(line).get('font-weight'),
      })),
    ).toEqual([
      { words: 'Nome do imovel', margin: '0px 0 0', size: '18px', weight: '600' },
      { words: 'Codigo: 0001', margin: '4px 0 0', size: '15px', weight: '400' },
      { words: 'Etapa: amanha', margin: '4px 0 0', size: '15px', weight: '400' },
    ]);
    expect(html).toContain('<strong>Codigo:</strong> 0001</p>');
  });

  it('is the name and a line per detail in the text', () => {
    expect(text).toBe('Titulo de teste\n\nNome do imovel\nCodigo: 0001\nEtapa: amanha\n');
  });
});

describe('a bold label inside a box', () => {
  const { html, text } = render({
    blocks: [{ type: 'box', label: 'Rotulo:', text: 'Um\nDois', keepLineBreaks: true }],
    footer: [],
  });

  it('is on a line of its own over the text in the html, 12 px under what precedes the box', () => {
    expect(html).toContain('<strong>Rotulo:</strong><br>Um<br>Dois</td>');
    expect(html).toContain('border-collapse:separate;margin:12px 0 0;width:100%');
  });

  it('starts the line of the text in the plain-text part', () => {
    expect(text).toBe('Titulo de teste\n\nRotulo: Um\nDois\n');
  });
});

describe('a link in the footer', () => {
  const { html, text } = render({
    blocks: [],
    footer: ['Antes', { label: 'Primeira', url: `${LINK}#a` }, { label: 'Segunda', url: LINK }],
  });

  it('is the phrase itself in the html, underlined, in a paragraph of its own', () => {
    const [first, second] = tagged(html, 'a') as [HtmlElement, HtmlElement];
    expect([textOf(first), textOf(second)]).toEqual(['Primeira', 'Segunda']);
    expect(attributeOf(first, 'href')).toBe(`${LINK}#a`);
    expect(styleOf(first).get('text-decoration')).toBe('underline');
    expect(styleOf(first).get('color')).toBe(EMAIL_COLOURS.primary.light);
    expect(tagged(html, 'p').map((line) => styleOf(line).get('margin'))).toEqual([
      '0px 0 0',
      '8px 0 0',
      '8px 0 0',
    ]);
  });

  it('is the phrase and the address in the plain-text part', () => {
    expect(text).toBe(`Titulo de teste\n\nAntes\nPrimeira: ${LINK}#a\nSegunda: ${LINK}\n`);
  });
});

// Board E1: the properties of a section.
describe('the items of a section', () => {
  const item = (name: string) =>
    ({ type: 'property-item', name, url: LINK, changes: [], reason: 'Motivo' }) as const;
  const borders = (blocks: EmailContent['blocks']) =>
    tagged(render({ blocks, footer: [] }).html, 'td')
      .map((cell) => styleOf(cell).get('border-bottom'))
      .filter((border) => border !== undefined);
  const LINE = `1px solid ${EMAIL_COLOURS.line.light}`;

  it('share one table, with a line between them and none after the last', () => {
    const blocks: EmailContent['blocks'] = [
      { type: 'section', title: 'Um' },
      item('a'),
      item('b'),
      { type: 'section', title: 'Dois' },
      item('c'),
    ];

    expect(borders(blocks)).toEqual([LINE, '0', '0']);
    // The page, the card, the brand, and one table per section.
    expect(tagged(render({ blocks, footer: [] }).html, 'table')).toHaveLength(5);
  });

  it('have the line after the last one too when the rest of the section follows', () => {
    const showing = {
      type: 'showing',
      text: 'Mostrando.',
      link: { label: 'Ver', url: LINK },
    } as const;

    expect(borders([item('a'), item('b'), showing])).toEqual([LINE, LINE]);
  });

  it('draws the badge as a pill before the name, only where there is one', () => {
    const { html } = render({
      blocks: [{ ...item('Com selo'), badge: 'Selo' }, item('Sem')],
      footer: [],
    });
    const pills = tagged(html, 'span').filter((span) => attributeOf(span, 'class') === 'e-pill');

    expect(pills.map((each) => textOf(each))).toEqual(['Selo']);
    expect(styleOf(pills[0] as HtmlElement).get('border-radius')).toBe('999px');
    expect(tagged(html, 'a').map((each) => textOf(each))).toEqual(['Com selo', 'Sem']);
  });
});
