// SPEC-004 BR-004-11, BR-004-12, BR-004-15, BR-004-20: what a Caixa detail page says. Pure: HTML in,
// data out. The page is UNTRUSTED (SC-24, SC-19): it is parsed with parse5, never rendered, every
// link it holds is resolved onto Caixa's own site before it is kept, and no text of it is ever
// logged (a matrícula's page can name people, SC-15). The fetching is `CaixaAccess` (AR-10): nothing
// here reaches the network.
import { brasiliaWallClockToInstant } from '../../common/clock/brasilia-time.js';
import { resolveOnCaixaSite } from '../../common/caixa-site.js';
import {
  attributeOf,
  childElementsOf,
  elementsOf,
  elementsWithin,
  firstElementWithText,
  hasClass,
  type HtmlElement,
  innerHtmlOf,
  ownTextOf,
  parentElementOf,
  parseWithinLimits,
  textOf,
} from '../../common/html/html-tree.js';
import { isBotProtectionPage } from '../caixa/bot-protection.js';
import {
  type DetailPage,
  type ExpenseRule,
  type Occupancy,
  PaymentMethod,
  type PhaseDate,
  type RoundPrices,
} from '../domain/detail-data.js';
import { parseCaixaMoney } from '../importer/parser.js';

/**
 * What reading a page gave. Only `page` carries data; the other three are WHY there is none:
 *  - `blocked`: Caixa's challenge page stands where the property should be (BR-004-20): never
 *    parsed, the whole collection stops;
 *  - `unavailable`: the page says the property is no longer for sale. The LIST decides availability
 *    (BR-004-08), so this is no verdict: the property is neither hidden nor marked here;
 *  - `unrecognised`: not a page this reader understands (a layout change, an error page, a page
 *    past the reading limits of `html-tree.ts`): a failed fetch of that one property (BR-004-21).
 */
export type ScrapeResult =
  | { kind: 'blocked' }
  | { kind: 'unavailable' }
  | { kind: 'unrecognised' }
  | { kind: 'page'; page: DetailPage };

/** The photo links kept from a gallery: a sanity bound against a hostile page, not the copy cap. */
const MAX_GALLERY_LINKS = 100;

/**
 * SC-24, SC-19: the page is untrusted, so what it can cost is bounded. A page over this is not
 * parsed at all (a real detail page is about 50 KB; the cap is far above it and well below
 * CAIXA_MAX_DOWNLOAD_BYTES), and what is kept of it is cut to these lengths.
 */
export const MAX_PAGE_CHARS = 2 * 1024 * 1024;
export const MAX_DESCRIPTION_CHARS = 5000;
export const MAX_TYPE_CHARS = 80;
export const MAX_EXPENSE_RULES = 30;
export const MAX_RULE_TYPE_CHARS = 80;
export const MAX_RULE_DESCRIPTION_CHARS = 500;
/** How far into a section its items are read, and how many methods or rules at most. */
const MAX_SECTION_CHARS = 50_000;

const UNAVAILABLE_TEXT = 'O imóvel que você procura não está mais disponível para venda';

/** The text of an element, whitespace (NBSP included) collapsed. */
function squash(text: string): string {
  return text.replace(/[\s\u00a0]+/g, ' ').trim();
}

/** Reads one detail page (BR-004-11). Never throws for a page's content. */
export function scrapeAuctionDetails(html: string): ScrapeResult {
  if (html.length > MAX_PAGE_CHARS) return { kind: 'unrecognised' };
  if (isBotProtectionPage(html)) return { kind: 'blocked' };

  const document = parseWithinLimits(html);
  if (document === null) return { kind: 'unrecognised' };
  const elements = elementsOf(document);
  const bodyText = elements
    .filter((element) => element.tagName === 'body')
    .map((body) => textOf(body))
    .join('');
  if (bodyText.includes(UNAVAILABLE_TEXT)) return { kind: 'unavailable' };

  const relatedBox = elements.find((element) => hasClass(element, 'related-box'));
  if (relatedBox === undefined && byId(elements, 'dadosImovel') === undefined) {
    return { kind: 'unrecognised' };
  }
  const relatedBoxHtml = relatedBox === undefined ? '' : innerHtmlOf(relatedBox);
  // Entity-decoded, whitespace-collapsed text of the whole page: where a label and its value are
  // read from (a commented-out line, like Caixa's hidden "Situação", is not text).
  const text = squash(bodyText);

  return {
    kind: 'page',
    page: {
      description: extractDescription(document, elements),
      propertyType: inertOrNull(labelledValue(elements, 'Tipo de imóvel'), MAX_TYPE_CHARS),
      occupancy: occupancyOf(labelledValue(elements, 'Situação')),
      phaseDates: extractPhaseDates(html),
      prices: extractPrices(text),
      paymentMethods: extractPaymentMethods(relatedBoxHtml),
      expenseRules: extractExpenseRules(relatedBoxHtml),
      photoUrls: extractPhotoUrls(elements),
      matriculaUrl: documentUrl(html, /ExibeDoc\(['"](\/editais\/matricula\/[^'"]+)['"]\)/i),
      editalUrl: documentUrl(html, /ExibeDoc\(['"](\/editais\/[A-Z0-9]+\.PDF)['"]\)/i),
      editalPublishedAt: extractEditalPublishedAt(text),
    },
  };
}

function byId(elements: readonly HtmlElement[], id: string): HtmlElement | undefined {
  return elements.find((element) => attributeOf(element, 'id') === id);
}

/** "Tipo de imóvel: <strong>Apartamento </strong>" -> "Apartamento"; null when absent or empty. */
function labelledValue(elements: readonly HtmlElement[], label: string): string | null {
  // The label is the span's own text; the value sits in a <strong> child.
  const span = elements.find(
    (element) => element.tagName === 'span' && squash(ownTextOf(element)) === `${label}:`,
  );
  const strong = span && childElementsOf(span).find((child) => child.tagName === 'strong');
  const value = strong === undefined ? '' : squash(textOf(strong));
  return value === '' ? null : value;
}

/** BR-004-15: only the two words Caixa uses give an answer; anything else is unknown. */
function occupancyOf(value: string | null): Occupancy | null {
  const word = (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (word === 'ocupado') return 'OCCUPIED';
  if (word === 'desocupado') return 'UNOCCUPIED';
  return null;
}

/**
 * Extracts the "Descrição:" paragraph of the related-box as plain text, or null when the page has
 * none. The text is what the browser would show: tags are never matched by pattern.
 */
function extractDescription(
  document: Parameters<typeof firstElementWithText>[0],
  elements: readonly HtmlElement[],
): string | null {
  const boxed = elementsWithin(elements, 'related-box');
  const label = firstElementWithText(
    document,
    'Descrição:',
    (element) => element.tagName === 'strong' && boxed.has(element),
  );
  const paragraph = label && parentElementOf(label);
  if (paragraph?.tagName !== 'p') return null;

  // SC-19: the description is the paragraph's text without its first <strong>, the label. Stripping
  // tags with a regex leaves markup behind when the input nests one tag inside another (CodeQL
  // js/incomplete-multi-character-sanitization), so it is read as text from the parsed DOM.
  const heading = elementsOf(paragraph).find((element) => element.tagName === 'strong');
  // Kept entity-encoded (&, < and > stay "&amp;", "&lt;", "&gt;"), so text that only looks like a
  // tag after parsing is stored inert; cut to a length first.
  return inert(textOf(paragraph, heading), MAX_DESCRIPTION_CHARS);
}

/** Text as kept: whitespace squashed at the edges, cut to `max`, entity-encoded (SC-19). */
function inert(text: string, max: number): string {
  return text
    .replace(/\u00a0/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim();
}

function inertOrNull(text: string | null, max: number): string | null {
  return text === null ? null : inert(text, max);
}

/**
 * BR-004-11: the minimum sale prices the page states. An SFI auction has "Valor mínimo de venda 1º
 * Leilão: R$ …" and "… 2º Leilão: R$ …"; the other modalities one "Valor mínimo de venda: R$ …".
 * An amount that is not a pt-BR amount is null (AR-17), never a guess.
 */
function extractPrices(text: string): RoundPrices {
  const amount = (pattern: RegExp) => {
    const cell = pattern.exec(text)?.[1];
    return cell === undefined ? null : parseCaixaMoney(cell);
  };
  return {
    first: amount(/Valor mínimo de venda\s*1º\s*Leilão:\s*R\$\s*([\d.,]+)/i),
    second: amount(/Valor mínimo de venda\s*2º\s*Leilão:\s*R\$\s*([\d.,]+)/i),
    single: amount(/Valor mínimo de venda:\s*R\$\s*([\d.,]+)/i),
  };
}

/**
 * The gallery: every thumbnail, else the preview, as links on Caixa's own site (SC-24), in page
 * order and without repeats.
 */
function extractPhotoUrls(elements: readonly HtmlElement[]): string[] {
  const thumbnails = elementsWithin(elements, 'thumbnails');
  const sources = elements
    .filter((element) => {
      const parent = parentElementOf(element);
      return element.tagName === 'img' && parent !== null && thumbnails.has(parent);
    })
    .flatMap((image) => attributeOf(image, 'src') ?? []);
  const gallery = byId(elements, 'preview');
  const preview = gallery && attributeOf(gallery, 'src');
  const raw = sources.length > 0 ? sources : preview === undefined ? [] : [preview];
  const urls: string[] = [];
  for (const source of raw) {
    const url = resolveOnCaixaSite(source);
    if (url === null || url.protocol !== 'https:') continue;
    if (!urls.includes(url.href)) urls.push(url.href);
    if (urls.length >= MAX_GALLERY_LINKS) break;
  }
  return urls;
}

/** The link a page's `ExibeDoc('...')` call names, resolved onto Caixa's site; null otherwise. */
function documentUrl(html: string, pattern: RegExp): string | null {
  const path = pattern.exec(html)?.[1];
  if (path === undefined) return null;
  return resolveOnCaixaSite(path)?.href ?? null;
}

/** "(Edital publicado em: 23/01/2026 11:58:46)" in Brasília local time (BR-004-12). */
function extractEditalPublishedAt(text: string): Date | null {
  const match = /Edital publicado em:\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/i.exec(
    text,
  );
  if (!match) return null;
  const [, day, month, year, hours, minutes, seconds] = match.map(Number);
  return brasiliaWallClockToInstant({
    year: year as number,
    month: month as number,
    day: day as number,
    hours: hours as number,
    minutes: minutes as number,
    seconds: seconds as number,
  });
}

/**
 * The text after the first match of `start` up to the first of `ends` (or the cap): found by one
 * pass for each pattern over the rest, never by a pattern that can restart at every position, so a
 * page repeating a label with no end costs a scan, not a quadratic one (SC-24). Null: no section.
 */
function sectionAfter(html: string, start: RegExp, ends: readonly RegExp[]): string | null {
  const found = start.exec(html);
  if (found === null) return null;
  const rest = html.slice(
    found.index + found[0].length,
    found.index + found[0].length + MAX_SECTION_CHARS,
  );
  const stops = ends.map((end) => end.exec(rest)?.index ?? rest.length);
  return rest.slice(0, Math.min(...stops));
}

/** `<i ...></i>&nbsp;text` items of a section, in order, each at most `max` of them. */
function sectionItems(section: string, max: number): string[] {
  const items: string[] = [];
  for (const [, text] of section.matchAll(/<i[^>]{0,200}><\/i>&nbsp;([^<]+)/gi)) {
    if (items.length >= max) break;
    items.push(text ?? '');
  }
  return items;
}

/**
 * Extracts payment methods from the related-box HTML. Looks for the "FORMAS DE PAGAMENTO
 * ACEITAS:" section; null when the page has none or names no method this product knows (BR-004-15:
 * a page that does not say is unknown, never "no financing").
 */
function extractPaymentMethods(html: string): PaymentMethod[] | null {
  const section = sectionAfter(html, /FORMAS DE PAGAMENTO ACEITAS:<br\s{0,10}\/?>/i, [
    /REGRAS PARA PAGAMENTO/i,
    /<\/p>/i,
  ]);
  if (section === null) return null;

  const methods: PaymentMethod[] = [];
  // Format: <i class="fa fa-info-circle"></i>&nbsp;Recursos próprios.<br>
  for (const rawText of sectionItems(section, 20)) {
    const text = rawText.toLowerCase().trim();
    let method: PaymentMethod | null = null;
    if (text.includes('recursos próprios') || text.includes('recursos proprios')) {
      method = PaymentMethod.OWN_RESOURCES;
    } else if (text.includes('fgts')) {
      method = PaymentMethod.FGTS;
    } else if (text.includes('financiamento')) {
      method = PaymentMethod.FINANCING;
    }
    if (method !== null && !methods.includes(method)) methods.push(method);
  }
  return methods.length > 0 ? methods : null;
}

/**
 * Extracts expense rules from the related-box HTML: the "REGRAS PARA PAGAMENTO DAS DESPESAS"
 * section; null when the page has none or lists nothing. At most MAX_EXPENSE_RULES, each cut and
 * entity-encoded like the description.
 */
function extractExpenseRules(html: string): ExpenseRule[] | null {
  const section = sectionAfter(
    html,
    /REGRAS PARA PAGAMENTO DAS DESPESAS[^:]{0,100}:<br\s{0,10}\/?>/i,
    [/<span/i, /<\/p>/i],
  );
  if (section === null) return null;

  const rules: ExpenseRule[] = [];
  // Format: <i class="fa fa-info-circle"></i>&nbsp;Condomínio: Sob responsabilidade do comprador.<br>
  for (const rawText of sectionItems(section, MAX_EXPENSE_RULES)) {
    const text = rawText.trim();
    const colon = text.indexOf(':');
    if (colon > 0) {
      rules.push({
        type: inert(text.substring(0, colon), MAX_RULE_TYPE_CHARS),
        description: inert(text.substring(colon + 1), MAX_RULE_DESCRIPTION_CHARS),
      });
    } else if (text !== '') {
      rules.push({ type: 'Geral', description: inert(text, MAX_RULE_DESCRIPTION_CHARS) });
    }
  }
  return rules.length > 0 ? rules : null;
}

/**
 * "DD/MM/YYYY - HHhMM" as Brasília wall-clock time: "26/01/2026 - 10h00" is 13:00 UTC on any server
 * (AR-23, BR-004-12). A date that is not a real calendar day is refused, not rolled over.
 */
function parseBrazilianDate(text: string): Date | null {
  const match = /(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{1,2})h(\d{2})/.exec(text);
  if (!match) return null;
  const [, day, month, year, hours, minutes] = match.map(Number) as [
    unknown,
    number,
    number,
    number,
    number,
    number,
  ];
  return realBrasiliaInstant({ year, month, day, hours, minutes });
}

/** A Brasília wall clock as an instant, or null when it is not a real day and time. */
function realBrasiliaInstant(clock: {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
  seconds?: number;
}): Date | null {
  const { month, day, hours, minutes, seconds = 0 } = clock;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  const instant = brasiliaWallClockToInstant(clock);
  // Brasília is UTC-3 all year: 31 February would roll into March; the round trip catches it.
  const probe = new Date(Date.UTC(clock.year, month - 1, day));
  return probe.getUTCMonth() === month - 1 ? instant : null;
}

/**
 * Extracts the round end dates (BR-004-12) from the page. Handles four layouts:
 * 1. SFI auction: "Data do 1º Leilão - DD/MM/YYYY - HHhMM" and "Data do 2º Leilão - ..."
 * 2. Open bidding: "Data da Licitação Aberta - DD/MM/YYYY - HHhMM"
 * 3. Online sale: the countdown's `strLista: "1@@" + "DD/MM/YYYY HH:MM:SS"`
 * 4. Direct online sale: no end date (an empty list)
 * Only layout 1 numbers its dates; the number travels with the date (BR-004-13).
 */
function extractPhaseDates(html: string): PhaseDate[] {
  const dates: PhaseDate[] = [];
  for (const ordinal of [1, 2] as const) {
    const written = new RegExp(
      `Data do ${ordinal}º Leilão\\s*-\\s*(\\d{2}/\\d{2}/\\d{4}\\s*-\\s*\\d{1,2}h\\d{2})`,
      'i',
    ).exec(html)?.[1];
    const date = written === undefined ? null : parseBrazilianDate(written);
    if (date !== null) dates.push({ ordinal, date });
  }
  if (dates.length > 0) return dates;

  const open = /Data da Licitação Aberta\s*-\s*(\d{2}\/\d{2}\/\d{4}\s*-\s*\d{1,2}h\d{2})/i.exec(
    html,
  )?.[1];
  if (open !== undefined) {
    const date = parseBrazilianDate(open);
    return date === null ? [] : [{ ordinal: null, date }];
  }

  // Direct online sales have an empty date string, so nothing matches.
  const countdown =
    /strLista:\s*"1@@"\s*\+\s*"(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})"/.exec(html);
  if (countdown) {
    const [, day, month, year, hours, minutes, seconds] = countdown.map(Number) as [
      unknown,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const date = realBrasiliaInstant({ year, month, day, hours, minutes, seconds });
    if (date !== null) dates.push({ ordinal: null, date });
  }
  return dates;
}
