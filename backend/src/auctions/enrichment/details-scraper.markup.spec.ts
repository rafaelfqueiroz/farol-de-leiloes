// #330: how the reader treats awkward and malformed markup, pinned through its public functions so
// that the HTML parser behind it can change without a parsed value changing (BR-004-11, BR-004-21).
// Synthetic pages only (TS-27). Each expectation is what the reader does, not what a page should say.
import { describe, expect, it } from 'vitest';
import { scrapeAuctionDetails, type ScrapeResult } from './details-scraper.js';
import { isBotProtectionPage } from '../caixa/bot-protection.js';
import { PaymentMethod } from '../domain/detail-data.js';

const SITE = 'https://venda-imoveis.caixa.gov.br';

function pageOf(result: ScrapeResult) {
  if (result.kind !== 'page') throw new Error(`expected a page, got ${result.kind}`);
  return result.page;
}

const scrape = (html: string) => pageOf(scrapeAuctionDetails(html));
const bare = (inner: string) => `<html><body><div class="related-box">${inner}</div></body></html>`;
const description = (inner: string) => scrape(bare(inner)).description;
const typeOf = (inner: string) => scrape(bare(inner)).propertyType;
const photos = (inner: string) => scrape(bare(inner)).photoUrls;

describe('a labelled value', () => {
  it('collapses whitespace and non-breaking spaces in the label and the value', () => {
    expect(
      typeOf(
        '<span>\n  Tipo&nbsp;de\t imóvel:&nbsp;\n<strong>\n Casa&nbsp;\n  térrea </strong></span>',
      ),
    ).toBe('Casa térrea');
  });

  it('decodes named and numeric entities', () => {
    expect(
      typeOf('<span>Tipo de im&oacute;vel: <strong>S&#227;o &#x4A;o&atilde;o</strong></span>'),
    ).toBe('São João');
  });

  it('is unknown when the value cell is missing, empty or not a direct child', () => {
    expect(typeOf('<span>Tipo de imóvel: </span>')).toBeNull();
    expect(typeOf('<span>Tipo de imóvel: <strong> &nbsp; </strong></span>')).toBeNull();
    expect(typeOf('<span>Tipo de imóvel: <em><strong>Casa</strong></em></span>')).toBeNull();
    expect(typeOf('<span><b>Tipo de imóvel:</b> <strong>Casa</strong></span>')).toBeNull();
  });

  it('takes the first matching span and its first value', () => {
    expect(
      typeOf(
        '<span>Tipo de imóvel: <strong>Casa</strong><strong>Sala</strong></span><span>Tipo de imóvel: <strong>Loja</strong></span>',
      ),
    ).toBe('Casa');
  });

  it('reads the label’s own text around comments and other children', () => {
    expect(
      typeOf('<span>Tipo de <!-- x -->imóvel:<i></i> <strong>Ca<!-- y -->sa</strong></span>'),
    ).toBe('Casa');
  });

  it('copes with upper-case tags and an unclosed row', () => {
    expect(typeOf('<SPAN>Tipo de imóvel: <STRONG>Casa</SPAN>')).toBe('Casa');
    expect(typeOf('<span>Tipo de imóvel: <strong>Casa')).toBe('Casa');
  });

  it('sees a span inside a template', () => {
    expect(typeOf('<template><span>Tipo de imóvel: <strong>Casa</strong></span></template>')).toBe(
      'Casa',
    );
  });
});

describe('the description paragraph', () => {
  const label = '<strong>Descrição:</strong><br>';

  it('decodes entities and accents, and drops comments', () => {
    expect(description(`<p>${label}&nbsp;&Aacute;rea <!-- x -->&quot;A&quot; &lt; 2 </p>`)).toBe(
      'Área "A" &lt; 2',
    );
  });

  it('keeps the text of script, style, noscript and template as page text', () => {
    expect(
      description(
        `<p>${label}a<script>b<i></script><style>c{}</style><noscript><u>d</u></noscript><template>e</template></p>`,
      ),
    ).toBe('ab&lt;i&gt;c{}&lt;u&gt;d&lt;/u&gt;e');
  });

  it('ends where a block element closes the paragraph', () => {
    expect(description(`<p>${label}antes<div>depois</div></p>`)).toBe('antes');
    expect(description(`<p>${label}antes<table><tr><td>depois</td></tr></table>`)).toBe(
      'antesdepois',
    );
    // The doctype changes the rule: in a standards page the table closes the paragraph.
    expect(
      scrape(`<!DOCTYPE html>${bare(`<p>${label}antes<table><tr><td>depois</td></tr></table>`)}`)
        .description,
    ).toBe('antes');
  });

  it('keeps text a table pushes in front of itself', () => {
    expect(description(`<table>fora<tr><td><p>${label}dentro</td></tr></table>`)).toBe('dentro');
  });

  it('removes the first strong and the first br of the paragraph, wherever they are', () => {
    expect(description('<p><strong>x</strong> <strong>Descrição:</strong> a<br>b<br>c</p>')).toBe(
      'Descrição: abc',
    );
    expect(description('<p><strong>Descrição:</strong><em><br>a</em><br>b</p>')).toBe('ab');
  });

  it('is empty, not absent, when nothing follows the label', () => {
    expect(description(`<p>${label}</p>`)).toBe('');
  });

  it('is absent when the label is not directly in a paragraph or not in the box', () => {
    expect(description('<p><span><strong>Descrição:</strong></span> a</p>')).toBeNull();
    expect(description('<p><em><strong>Descrição:</strong><br></em>a</p>')).toBeNull();
    expect(description('<div><strong>Descrição:</strong> a</div>')).toBeNull();
    expect(scrape(`${bare('')}<p>${label}fora</p>`).description).toBeNull();
    expect(description(`<template><p>${label}a</p></template>`)).toBeNull();
  });
});

describe('which element is the description’s label', () => {
  it('is matched on its whole text, however it is split and spaced', () => {
    expect(description('<p><strong>\n &nbsp;Descri<b></b>ção: </strong><br>a</p>')).toBe('a');
    expect(description('<p><strong>Descrição: x</strong><br>a</p>')).toBeNull();
    expect(description('<p><strong>Descrição :</strong><br>a</p>')).toBeNull();
  });

  it('is the first match in page order, nested or not', () => {
    expect(description('<p><strong><strong>Descrição:</strong></strong>a</p>')).toBe('a');
    expect(description('<p><strong>x<strong>Descrição:</strong></strong>a</p>')).toBeNull();
    expect(
      description('<p><strong>Descrição:</strong>a</p><p><strong>Descrição:</strong>b</p>'),
    ).toBe('a');
  });
});

describe('the gallery', () => {
  it('falls back to the preview when the list is empty or has no sources', () => {
    const preview = '<img id="preview" src="/fotos/P.jpg">';
    expect(photos(`<div class="thumbnails"></div>${preview}`)).toEqual([`${SITE}/fotos/P.jpg`]);
    expect(photos(`<div class="thumbnails"><img></div>${preview}`)).toEqual([
      `${SITE}/fotos/P.jpg`,
    ]);
  });

  it('takes only the first preview', () => {
    expect(photos('<img id="preview"><img id="preview" src="/fotos/P.jpg">')).toEqual([]);
  });

  it('decodes entities in an address and keeps the first of a repeated attribute', () => {
    expect(
      photos('<div class="a thumbnails b"><IMG SRC="/fotos/A.jpg?a=1&amp;b=2" src="/fotos/B.jpg">'),
    ).toEqual([`${SITE}/fotos/A.jpg?a=1&b=2`]);
  });

  it('finds images at any depth of the list, in page order, but not behind a template', () => {
    expect(
      photos(
        '<div class="thumbnails"><a><span><img src="/fotos/1.jpg"></span></a><template><img src="/fotos/t.jpg"></template><img src="/fotos/2.jpg"></div>',
      ),
    ).toEqual([`${SITE}/fotos/1.jpg`, `${SITE}/fotos/2.jpg`]);
  });

  it('counts an image inside the list, not one that carries the class itself', () => {
    expect(photos('<img class="thumbnails" src="/fotos/1.jpg">')).toEqual([]);
  });

  it('matches class names with their case', () => {
    expect(photos('<div class="Thumbnails"><img src="/fotos/1.jpg"></div>')).toEqual([]);
  });
});

describe('what decides the kind of page', () => {
  const gone = 'O imóvel que você procura não está mais disponível para venda';

  it('reads the unavailable text from body text, entities included, not from a comment', () => {
    expect(scrapeAuctionDetails(`<p>${gone.replace('ó', '&oacute;')}</p>`).kind).toBe(
      'unavailable',
    );
    expect(scrapeAuctionDetails(`<script>alert("${gone}")</script><body></body>`).kind).toBe(
      'unrecognised',
    );
    expect(scrapeAuctionDetails(`<body><script>alert("${gone}")</script>`).kind).toBe(
      'unavailable',
    );
    expect(scrapeAuctionDetails(bare(`<!-- ${gone} -->`)).kind).toBe('page');
  });

  it('is a page with the property block alone, template or not', () => {
    expect(scrapeAuctionDetails('<div id="dadosImovel"></div>').kind).toBe('page');
    expect(scrapeAuctionDetails('<template><div id="dadosImovel"></div></template>').kind).toBe(
      'page',
    );
    expect(scrapeAuctionDetails('<!-- <div id="dadosImovel"></div> -->').kind).toBe('unrecognised');
  });

  it('reads the sections of a box whose markup is re-serialised', () => {
    const page = scrape(
      bare(
        "<P>FORMAS DE PAGAMENTO ACEITAS:<BR/><I class='x'></I>&#160;Recursos pr&oacute;prios.<BR></P>",
      ),
    );
    expect(page.paymentMethods).toEqual([PaymentMethod.OWN_RESOURCES]);
  });

  it('keeps entities in an expense rule encoded once, from the re-serialised box', () => {
    const page = scrape(
      bare(
        'REGRAS PARA PAGAMENTO DAS DESPESAS:<br><i></i>&nbsp;A &amp; B:&nbsp;"c"&nbsp;d &gt; e<br></p>',
      ),
    );
    expect(page.expenseRules).toEqual([
      { type: 'A &amp;amp; B', description: '&amp;nbsp;"c"&amp;nbsp;d &amp;gt; e' },
    ]);
  });

  it('reads a very deeply nested box', () => {
    const depth = 2000;
    expect(
      typeOf(`${'<div>'.repeat(depth)}<span>Tipo de imóvel: <strong>Casa</strong></span>`),
    ).toBe('Casa');
  });
});

describe('where a challenge’s resource is seen (BR-004-20)', () => {
  const url = 'https://cdn.perfdrive.com/x.js';

  it.each([
    `<template><script src="${url}"></script></template>`,
    `<svg><a xlink:href="${url}">x</a></svg>`,
    `<LINK HREF="  ${url}  ">`,
    `<table><a href="${url}">`,
    `<body><p><iframe src="${url.replace('/x', '&#47;x')}">`,
  ])('blocks on %s', (html) => {
    expect(isBotProtectionPage(html)).toBe(true);
  });

  it.each([
    `<!-- <script src="${url}"></script> -->`,
    `<noscript><a href="${url}">x</a></noscript>`,
    `<script>var a = '<a href="${url}">';</script>`,
    `<p data-src="${url}">${url}</p>`,
    `<a href="/ok" href="${url}">x</a>`,
  ])('does not block on %s', (html) => {
    expect(isBotProtectionPage(html)).toBe(false);
  });
});
