// SPEC-004 SC-24, SC-19: Caixa's HTML is untrusted. A hostile or broken page must cost little and
// must not fill the database. Kept apart from details-scraper.spec.ts on purpose: these are CPU
// assertions that need no time-zone matrix, and run five times at once under coverage on a busy CI
// machine they took longer than the default test timeout (a 1 MiB page parses in about 70 ms plain
// and about 280 ms under coverage instrumentation: linear, but six parses per case add up).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultTreeAdapter } from 'parse5';
import { scrapeAuctionDetails, type ScrapeResult } from './details-scraper.js';
import { isBotProtectionPage } from '../caixa/bot-protection.js';
import { parseHtml } from '../../common/html/html-tree.js';

/** Generous: the shape of the cost is asserted, not a wall-clock bound a loaded machine breaks. */
const CI_TIMEOUT_MS = 60_000;

function pageOf(result: ScrapeResult) {
  if (result.kind !== 'page') throw new Error(`expected a page, got ${result.kind}`);
  return result.page;
}

describe('Details Scraper: a hostile page', () => {
  const MiB = 1024 * 1024;
  const bare = (inner: string) =>
    `<html><body><div class="related-box">${inner}</div></body></html>`;

  it('is refused before it is parsed when it is over the page cap', () => {
    const result = scrapeAuctionDetails(bare('x'.repeat(2 * MiB + 1)));

    expect(result).toEqual({ kind: 'unrecognised' });
  });

  // Timing on a loaded machine is noisy, so the proof is the SHAPE: four times the page costs
  // about four times the time (a pattern that restarts at every position costs sixteen).
  const fastest = (html: string) => {
    const runs = Array.from({ length: 2 }, () => {
      const started = performance.now();
      const result = scrapeAuctionDetails(html);
      expect(result.kind).toBe('page');
      return performance.now() - started;
    });
    return Math.min(...runs);
  };

  it.each([
    ['payment sections that never end', 'FORMAS DE PAGAMENTO ACEITAS:<br>'],
    ['expense sections that never end', 'REGRAS PARA PAGAMENTO DAS DESPESAS (caso existam):<br>'],
    ['open-ended items', '<i class="x"></i>&nbsp;Recursos próprios'],
    ['unclosed item tags', '<i class="x"'],
  ])('is read in linear time for 1 MiB of %s', { timeout: CI_TIMEOUT_MS }, (_, unit) => {
    const page = (bytes: number) => bare(unit.repeat(Math.ceil(bytes / unit.length)));
    const small = fastest(page(MiB / 4));
    const large = fastest(page(MiB));

    expect(large).toBeLessThan(small * 8 + 100); // linear is ~4x; quadratic would be ~16x
    expect(large).toBeLessThan(CI_TIMEOUT_MS / 4); // and never anywhere near a stall
  });

  it('bounds the length of what it keeps: description, type, expense rules', () => {
    const long = 'a'.repeat(100_000);
    const rules = Array.from(
      { length: 500 },
      (_, i) => `<i class="x"></i>&nbsp;Tipo${i}: ${long.slice(0, 2000)}<br>`,
    ).join('');
    const result = scrapeAuctionDetails(
      `<html><body><div class="related-box"><p><strong>Descrição:</strong><br>${long}</p>
        REGRAS PARA PAGAMENTO DAS DESPESAS:<br>${rules}</p></div>
        <span>Tipo de imóvel: <strong>${long}</strong></span></body></html>`,
    );

    const page = pageOf(result);
    expect(page.description?.length).toBeLessThanOrEqual(5000);
    expect(page.propertyType?.length).toBeLessThanOrEqual(80);
    expect(page.expenseRules?.length).toBeLessThanOrEqual(30);
    for (const rule of page.expenseRules ?? []) {
      expect(rule.type.length).toBeLessThanOrEqual(80);
      expect(rule.description.length).toBeLessThanOrEqual(500);
    }
  });

  it('keeps the property type and the expense rules inert, as it does the description (SC-19)', () => {
    const page = pageOf(
      scrapeAuctionDetails(
        `<html><body><div class="related-box">REGRAS PARA PAGAMENTO DAS DESPESAS:<br><i></i>&nbsp;Taxa &amp; <b>x</b>: a &lt;script&gt;<br></p></div>
          <span>Tipo de imóvel: <strong>Casa &amp; &lt;b&gt;</strong></span></body></html>`,
      ),
    );

    expect(page.propertyType).toBe('Casa &amp; &lt;b&gt;');
    for (const rule of page.expenseRules ?? [])
      expect(`${rule.type}${rule.description}`).not.toMatch(/[<>]/);
  });

  it('keeps a gallery of exactly 100, and caps one of 101', () => {
    const gallery = (n: number) =>
      bare(
        `<div class="thumbnails">${Array.from({ length: n }, (_, i) => `<img src="/fotos/F${i}.jpg">`).join('')}</div>`,
      );

    expect(pageOf(scrapeAuctionDetails(gallery(100))).photoUrls).toHaveLength(100);
    expect(pageOf(scrapeAuctionDetails(gallery(101))).photoUrls).toHaveLength(100);
  });
});

// Robustness: for each shape below, reading a page takes time in proportion to its size. Each case
// reads the shape at one size and at eight times it, so the assertion does not depend on how fast
// the machine is: linear is about 8x, a step that looks at every other element for each element
// about 64x. Every page here is within the reading limits (below).
describe('Details Scraper: reading time grows linearly for these page shapes', () => {
  const TIMES = 8;
  const MOST = 24;
  /** Nesting near the deepest a page may be. */
  const DEEP = 400;

  const box = (inner: string) =>
    `<html><body><div class="related-box">${inner}</div></body></html>`;
  const label = '<strong>Descrição:</strong><br>';
  const paragraph = (inner: string) => box(`<p>${label}${inner}</p>`);
  const image = '<img src="/fotos/F1.jpg">';

  /** The processor time of one run, which waiting for a busy machine is not part of. */
  const timeOf = (work: () => void) => {
    const started = process.cpuUsage();
    work();
    const { user, system } = process.cpuUsage(started);
    return (user + system) / 1000;
  };

  const growth = <T>(read: (html: string) => T, page: (n: number) => string, n: number) => {
    const small = page(n);
    const large = page(n * TIMES);
    const warmUp = read(large);
    let smallest = Infinity;
    let largest = Infinity;
    // Alternated, so that a busy spell falls on both sizes; the best of each is compared.
    for (let run = 0; run < 3; run++) {
      smallest = Math.min(
        smallest,
        timeOf(() => read(small)),
      );
      largest = Math.min(
        largest,
        timeOf(() => read(large)),
      );
    }
    // Under a millisecond the clock and the runtime are most of what is measured.
    return { warmUp, ratio: largest / Math.max(smallest, 1) };
  };

  const many = (unit: string) => (n: number) => unit.repeat(n);
  /** `n` elements, in chains of DEEP nested ones. */
  const chains = (tag: string) => (n: number) => {
    const [name] = tag.split(' ');
    return `${`<${tag}>`.repeat(DEEP)}x${`</${name}>`.repeat(DEEP)}`.repeat(n / DEEP);
  };
  const deep = '<span>'.repeat(DEEP);

  it.each<[string, (n: number) => string, number]>([
    ['line breaks in the description', (n) => paragraph(many('<br>')(n)), 4000],
    ['strong elements in the description', (n) => paragraph(many('<strong></strong>')(n)), 4000],
    ['elements nested in the description', (n) => paragraph(chains('span')(n)), 4000],
    ['strong elements nested in the description', (n) => paragraph(chains('strong')(n)), 4000],
    ['children of the property box', (n) => box(many('<i></i>x')(n)), 4000],
    ['elements nested in the property box', (n) => box(chains('div')(n)), 4000],
    ['spans', (n) => box(many('<span>a: <strong>b</strong></span>')(n)), 1500],
    ['images in the gallery', (n) => box(`<div class="thumbnails">${many(image)(n)}</div>`), 4000],
    [
      'images deep in the gallery',
      (n) => box(`<div class="thumbnails">${deep}${many(image)(n)}</div>`),
      4000,
    ],
    [
      'images under an element with many class names',
      (n) => box(`<div class="${'a '.repeat(n)}">${many(image)(n)}</div>`),
      4000,
    ],
    [
      'labels deep outside the property box',
      (n) => `${box('')}${deep}${many('<strong>Descrição:</strong>')(n)}`,
      2500,
    ],
    [
      'attributes on one element',
      (n) => box(`<div ${Array.from({ length: n }, (_, i) => `a${i}`).join(' ')}>`),
      4000,
    ],
    [
      'elements before and inside a table',
      (n) => box(`${many('<i></i>')(n)}<table>${many('<br>')(n)}`),
      2500,
    ],
    ['closing tags that close nothing', (n) => box(`${deep}${'</p></x>'.repeat(n)}`), 4000],
  ])('%s', (_, page, n) => {
    const { warmUp, ratio } = growth(scrapeAuctionDetails, page, n);

    // The large page is read in full, so there is something to measure.
    expect(warmUp.kind).toBe('page');
    expect(ratio).toBeLessThan(MOST);
  });

  // The challenge probe reads at most 256 KiB, so its sizes stay under that.
  it.each<[string, (n: number) => string, number]>([
    ['links', many('<a href="/a"></a>'), 1800],
    ['resources of both kinds', many('<img src="/a"><a href="/a"></a>'), 1000],
    ['nested links and boxes', chains('div src="/a"'), 800],
  ])('looking for a challenge among %s', (_, page, n) => {
    expect(growth(isBotProtectionPage, page, n).ratio).toBeLessThan(MOST);
  });
});

// SC-24, BR-004-20, BR-004-21: reading a page stops at a limit on its elements and comments, on how
// deeply its elements are open and on the attribute text it holds. A page past a limit is one the
// reader does not understand. What is built is counted, so nothing here depends on the machine.
describe('Details Scraper: a page past the reading limits', () => {
  const MOST_NODES = 50_000;
  const MOST_DEPTH = 512;
  const resource = '<script src="https://cdn.perfdrive.com/x.js"></script>';

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const box = (inner: string) =>
    `<html><body><div class="related-box">${inner}</div></body></html>`;
  const numbered = (n: number, tag: string) =>
    Array.from({ length: n }, (_, i) => `<${tag} a=${i}>`).join('');

  /** Call before reading a page; the result says how many elements each reading of it built. */
  const countReadings = () => {
    const documents = vi.spyOn(defaultTreeAdapter, 'createDocument');
    const elements = vi.spyOn(defaultTreeAdapter, 'createElement');
    return () => {
      const starts = documents.mock.invocationCallOrder;
      return starts.map(
        (start, reading) =>
          elements.mock.invocationCallOrder.filter(
            (order) => order > start && order < (starts[reading + 1] ?? Infinity),
          ).length,
      );
    };
  };
  /** The elements a page writes out itself, and the few the parser always adds. */
  const written = (html: string) => (html.match(/<[a-z]/gi)?.length ?? 0) + 8;

  /** Each page, and the most elements a reading that stops at the limits may build. */
  const PAST: [string, string, number][] = [
    ['more elements than the limit', box('<br>'.repeat(60_000)), MOST_NODES],
    [
      'more elements than the limit, second page',
      box(`<p>${numbered(300, 'i')}</p>${'<div>x</div>'.repeat(300)}`),
      MOST_NODES,
    ],
    ['deeper than the limit', box('<span>'.repeat(3000)), MOST_DEPTH + 8],
    [
      'deeper than the limit, second page',
      box(`${numbered(3000, 'b')}${'<a></a>'.repeat(3000)}`),
      MOST_DEPTH + 8,
    ],
    [
      'more attribute text than the limit',
      box(`<p><b a="${'x'.repeat(100_000)}"></p>${'<div>x</div>'.repeat(100)}`),
      100,
    ],
  ];

  it.each(PAST)('is unrecognised and read no further: %s', (_, html, most) => {
    const readings = countReadings();

    expect(scrapeAuctionDetails(html)).toEqual({ kind: 'unrecognised' });
    // The last reading is the one for the property's data.
    expect(readings()[0]).toBeLessThanOrEqual(most);
    expect(readings().slice(-1)[0]).toBeLessThanOrEqual(most);
  });

  it.each(PAST)('is looked through for a challenge at a bounded cost: %s', (_, html, most) => {
    const readings = countReadings();

    expect(isBotProtectionPage(html)).toBe(false);
    const [limited, ...again] = readings();
    expect(limited).toBeLessThanOrEqual(most);
    // Looking past the limit builds no more than the page writes out.
    for (const built of again) expect(built).toBeLessThanOrEqual(written(html));
  });

  it('counts comments as it counts elements', () => {
    const documents = vi.spyOn(defaultTreeAdapter, 'createDocument');
    const built = vi.spyOn(defaultTreeAdapter, 'createCommentNode');

    expect(scrapeAuctionDetails(box('<!--x-->'.repeat(60_000)))).toEqual({ kind: 'unrecognised' });
    // Only the last reading, the one for the property's data: the challenge check reads first.
    const start = documents.mock.invocationCallOrder.slice(-1)[0] as number;
    const own = built.mock.invocationCallOrder.filter((order) => order > start);
    expect(own.length).toBeLessThanOrEqual(MOST_NODES);
  });

  it('reads a page at the limit of elements, and not one past it', () => {
    // html, head, body and the box are the other four.
    const page = (breaks: number) => scrapeAuctionDetails(box('<br>'.repeat(breaks))).kind;

    expect(page(MOST_NODES - 4)).toBe('page');
    expect(page(MOST_NODES - 3)).toBe('unrecognised');
  });

  it('reads a page at the limit of depth, and not one past it', () => {
    // html, body and the box are open around the spans.
    const page = (spans: number) => scrapeAuctionDetails(box('<span>'.repeat(spans))).kind;

    expect(page(MOST_DEPTH - 3)).toBe('page');
    expect(page(MOST_DEPTH - 2)).toBe('unrecognised');
  });

  it('is an error for markup the product wrote itself, never a part of it', () => {
    expect(() => parseHtml(box('<br>'.repeat(MOST_NODES)))).toThrow('past the reading limits');
    expect(parseHtml(box('')).childNodes.length).toBeGreaterThan(0);
  });

  it('reads attribute text as long as a page can write', () => {
    const html = box(`<div title="${'x'.repeat(2 * 1024 * 1024 - 200)}"></div>`);

    expect(scrapeAuctionDetails(html).kind).toBe('page');
  });

  it.each(PAST)('still finds a challenge resource after the limit: %s', (_, html) => {
    expect(isBotProtectionPage(`${html}${resource}`)).toBe(true);
    expect(scrapeAuctionDetails(`${html}${resource}`)).toEqual({ kind: 'blocked' });
  });

  const url = 'https://cdn.perfdrive.com/x.js';
  const long = box('<br>'.repeat(50_001));

  it.each([
    `<img src="${url}">`,
    `<a href="${url}">x</a>`,
    `<svg><a xlink:href="${url}">x</a></svg>`,
    `<svg><style><a href="${url}"></a></style></svg>`,
    `<script>a</script><LINK HREF="${url}">`,
  ])('finds %s after the limit', (after) => {
    expect(isBotProtectionPage(`${long}${after}`)).toBe(true);
  });

  it.each([
    `<!-- <img src="${url}"> -->`,
    `<script>var a = '<img src="${url}">';</script>`,
    `<noscript><img src="${url}"></noscript>`,
    `<style><img src="${url}"></style>`,
    `<textarea><img src="${url}"></textarea>`,
    `<p data-src="${url}">${url}</p>`,
  ])('does not take %s after the limit for a resource', (after) => {
    expect(isBotProtectionPage(`${long}${after}`)).toBe(false);
  });
});
