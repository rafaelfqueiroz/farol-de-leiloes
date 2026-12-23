// SPEC-004 SC-24, SC-19: Caixa's HTML is untrusted. A hostile or broken page must cost little and
// must not fill the database. Kept apart from details-scraper.spec.ts on purpose: these are CPU
// assertions that need no time-zone matrix, and run five times at once under coverage on a busy CI
// machine they took longer than the default test timeout (a 1 MiB page parses in about 70 ms plain
// and about 280 ms under coverage instrumentation: linear, but six parses per case add up).
import { describe, expect, it } from 'vitest';
import { scrapeAuctionDetails, type ScrapeResult } from './details-scraper.js';
import { isBotProtectionPage } from '../caixa/bot-protection.js';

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
// about 64x.
describe('Details Scraper: reading time grows linearly for these page shapes', () => {
  const TIMES = 8;
  const MOST = 24;

  const box = (inner: string) =>
    `<html><body><div class="related-box">${inner}</div></body></html>`;
  const label = '<strong>Descrição:</strong><br>';
  const paragraph = (inner: string) => box(`<p>${label}${inner}</p>`);
  const image = '<img src="/fotos/F1.jpg">';

  /** The best of a few runs after a warm-up one: a busy machine only ever adds time. */
  const bestOf = (work: () => void) => {
    work();
    let best = Infinity;
    for (let run = 0; run < 3; run++) {
      const started = performance.now();
      work();
      best = Math.min(best, performance.now() - started);
    }
    return best;
  };

  const growth = (read: (html: string) => unknown, page: (n: number) => string, n: number) => {
    const small = page(n);
    const large = page(n * TIMES);
    // Under a millisecond the clock and the runtime are most of what is measured.
    const base = Math.max(
      bestOf(() => read(small)),
      1,
    );
    return bestOf(() => read(large)) / base;
  };

  const many = (unit: string) => (n: number) => unit.repeat(n);
  const nested = (tag: string) => (n: number) => `<${tag}>`.repeat(n) + 'x';

  it.each<[string, (n: number) => string]>([
    ['line breaks in the description', (n) => paragraph(many('<br>')(n))],
    ['strong elements in the description', (n) => paragraph(many('<strong></strong>')(n))],
    ['elements nested in the description', (n) => paragraph(nested('span')(n))],
    ['strong elements nested in the description', (n) => paragraph(nested('strong')(n))],
    ['children of the property box', (n) => box(many('<i></i>x')(n))],
    ['elements nested in the property box', (n) => box(nested('div')(n))],
    ['spans', (n) => box(many('<span>a: <strong>b</strong></span>')(n))],
    ['images in the gallery', (n) => box(`<div class="thumbnails">${many(image)(n)}</div>`)],
    [
      'images deep in the gallery',
      (n) => box(`<div class="thumbnails">${'<span>'.repeat(n)}${many(image)(n)}</div>`),
    ],
    [
      'images under an element with many class names',
      (n) => box(`<div class="${'a '.repeat(n)}">${many(image)(n)}</div>`),
    ],
    [
      'labels deep outside the property box',
      (n) => `${box('')}${'<span>'.repeat(n)}${many('<strong>Descrição:</strong>')(n)}`,
    ],
    [
      'attributes on one element',
      (n) => box(`<div ${Array.from({ length: n }, (_, i) => `a${i}`).join(' ')}>`),
    ],
    [
      'elements before and inside a table',
      (n) => box(`${many('<i></i>')(n)}<table>${many('<br>')(n)}`),
    ],
    ['closing tags that close nothing', (n) => box('<span>'.repeat(n) + '</p></x>'.repeat(n))],
  ])('%s', (_, page) => {
    expect(growth(scrapeAuctionDetails, page, 4000)).toBeLessThan(MOST);
  });

  // The challenge probe reads at most 256 KiB, so its sizes stay under that.
  it.each<[string, (n: number) => string]>([
    ['links', many('<a href="/a"></a>')],
    ['resources of both kinds', many('<img src="/a"><a href="/a"></a>')],
    ['nested links and boxes', (n) => '<div src="/a">'.repeat(n)],
  ])('looking for a challenge among %s', (_, page) => {
    expect(growth(isBotProtectionPage, page, 1000)).toBeLessThan(MOST);
  });
});
