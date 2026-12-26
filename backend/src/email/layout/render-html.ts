// SPEC-008 part L: the HTML part, as mail programs take it (boards E0 to E9): presentation tables,
// light colours inline, system fonts, one column of at most 600 px, no image, script, web font or
// hidden text. The dark colours are one style block; a program that drops it shows the light design.
// Takes a message already prepared by render-email.ts. Every value goes through the shared escaper
// (#196): nothing here writes a value as markup.
import { escapeHtml, escapeHtmlWithLineBreaks } from '../../common/html/escape-html.js';
import { BRAND_TEXT } from '../email-text.js';
import type { Block, EmailContent, Field, PageLink } from './blocks.js';
import { EMAIL_COLOURS, type EmailColour } from './colours.js';

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

const light = (name: EmailColour) => EMAIL_COLOURS[name].light;
const dark = (name: EmailColour) => `${EMAIL_COLOURS[name].dark}!important`;

/** Each class an element carries, with what it turns into in the dark scheme. */
const DARK_STYLES = [
  `.e-bg{background-color:${dark('bg')};color:${dark('ink')}}`,
  `.e-card{background-color:${dark('surface')};border-color:${dark('line')}}`,
  `.e-box{background-color:${dark('surface-muted')};color:${dark('ink')}}`,
  `.e-ink{color:${dark('ink')}}`,
  `.e-muted{color:${dark('ink-muted')}}`,
  `.e-link{color:${dark('primary')}}`,
  `.e-brand{color:${dark('primary')};border-color:${dark('accent')}}`,
  `.e-error{color:${dark('error')}}`,
  `.e-warning{color:${dark('warning')}}`,
  `.e-button{background-color:${dark('primary')}}`,
  `.e-button-text{color:${dark('on-primary')}}`,
  `.e-rule{border-color:${dark('line')}}`,
  `.e-section{color:${dark('ink')};border-color:${dark('primary')}}`,
  `.e-pill{background-color:${dark('primary-soft')};color:${dark('primary')}}`,
].join('\n');

interface TextStyle {
  readonly size: number;
  readonly height: number;
  readonly weight: number;
  readonly colour: EmailColour;
  readonly className: string;
}

const BODY: TextStyle = { size: 16, height: 24, weight: 400, colour: 'ink', className: 'e-ink' };
const HINT: TextStyle = {
  size: 14,
  height: 20,
  weight: 400,
  colour: 'ink-muted',
  className: 'e-muted',
};
const DEADLINE: TextStyle = {
  size: 15,
  height: 22,
  weight: 600,
  colour: 'warning',
  className: 'e-warning',
};
const FOOTER: TextStyle = { ...HINT, size: 13 };
const CARD_NAME: TextStyle = { ...BODY, size: 18, height: 26, weight: 600 };
const CARD_DETAIL: TextStyle = { ...BODY, size: 15, height: 22 };
const SHOWING: TextStyle = { ...BODY, size: 15, height: 22 };

type Item = Extract<Block, { type: 'property-item' }>;

/** A paragraph `above` px under what precedes it; `inner` is markup this file wrote. */
function paragraph(inner: string, above: number, style: TextStyle = BODY): string {
  // A value with no space in it (a name, a subject) breaks instead of widening the message.
  return `<p class="${style.className}" style="margin:${above}px 0 0;font-size:${style.size}px;line-height:${style.height}px;font-weight:${style.weight};color:${light(style.colour)};word-break:break-word">${inner}</p>`;
}

/** A sentence as markup, each value of `strong` in bold where `{name}` stands for it. */
function sentence(text: string, strong: Readonly<Record<string, string>> = {}): string {
  // Split with the placeholders kept: the odd pieces are names, the even ones our own words. One
  // pass, so a value is never read for placeholders.
  return text
    .split(/\{(\w+)\}/)
    .map((piece, index) => {
      if (index % 2 === 0) return escapeHtml(piece);
      const value = strong[piece];
      return value === undefined ? `{${piece}}` : `<strong>${escapeHtml(value)}</strong>`;
    })
    .join('');
}

/** The grey box; `inner` is markup this file wrote. */
function box(inner: string, above: number): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;margin:${above}px 0 0;width:100%"><tr><td class="e-box" bgcolor="${light('surface-muted')}" style="background:${light('surface-muted')};border-radius:6px;padding:12px 16px;font-size:14px;line-height:22px;color:${light('ink')};word-break:break-word">${inner}</td></tr></table>`;
}

/** A "label: value" line, the label in bold. */
function field({ label, value }: Field, above: number, style?: TextStyle): string {
  return paragraph(`<strong>${escapeHtml(label)}</strong> ${escapeHtml(value)}`, above, style);
}

/** A link that is a phrase in a line of text. */
function phraseLink(label: string, url: string): string {
  return `<a class="e-link" href="${escapeHtml(url)}" style="color:${light('primary')};text-decoration:underline;font-weight:600">${escapeHtml(label)}</a>`;
}

/** The heading of a part of the message, over its line (board E1). */
function sectionHeading(title: string): string {
  return `<h2 class="e-section" style="margin:32px 0 0;padding:0 0 8px;font-size:18px;line-height:26px;font-weight:600;color:${light('ink')};border-bottom:2px solid ${light('primary')};word-break:break-word">${escapeHtml(title)}</h2>`;
}

// The items of a list are many, and a mail program may cut a long message: each line of an item
// carries only the style it needs, and the row passes the rest on.

/** A line of a change, its "R$" kept on the line of its amount (board E1). */
// A function, not a string: in a replacement string `$&` would stand for the match.
const unbroken = (markup: string): string => markup.replaceAll('R$ ', () => 'R$&nbsp;');

/** One line of an item under its name; `inner` is markup this file wrote. */
function itemLine(inner: string, size: number, height: number, style: TextStyle): string {
  const weight = style.weight === 400 ? '' : `font-weight:${style.weight};`;
  return `<p class="${style.className}" style="margin:4px 0 0;font-size:${size}px;line-height:${height}px;${weight}color:${light(style.colour)}">${inner}</p>`;
}

const CHANGE: TextStyle = { ...BODY, weight: 600 };

/** The pill before a name (board E1; 13 px, the smallest text of an e-mail, board E0). */
function pill(label: string): string {
  return `<span class="e-pill" style="display:inline-block;padding:1px 8px;margin:0 6px 0 0;border-radius:999px;background:${light('primary-soft')};color:${light('primary')};font-size:13px;line-height:18px;font-weight:600">${escapeHtml(label)}</span>`;
}

function itemRow({ badge, name, url, changes, reason }: Item, ruled: boolean): string {
  const rule = ruled ? `1px solid ${light('line')}` : '0';
  return `<tr><td class="e-rule" style="padding:14px 0;border-bottom:${rule};word-break:break-word"><p style="margin:0;font-size:16px;line-height:24px">${badge === undefined ? '' : pill(badge)}${phraseLink(name, url)}</p>${changes.map((change) => itemLine(unbroken(escapeHtml(change)), 15, 22, CHANGE)).join('')}${itemLine(escapeHtml(reason), 13, 20, HINT)}</td></tr>`;
}

/** The items that follow one another, as one list. */
function itemList(rows: readonly string[]): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%">\n${rows.join('\n')}\n</table>`;
}

/** 44 px high: 12 px above and below a 20 px line. */
function button(label: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:separate;margin:24px 0 0"><tr><td class="e-button" bgcolor="${light('primary')}" style="background:${light('primary')};border-radius:6px"><a class="e-button-text" href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;font-size:16px;line-height:20px;font-weight:600;color:${light('on-primary')};text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;
}

function blockHtml(block: Exclude<Block, Item>, previous: Block | undefined): string {
  switch (block.type) {
    case 'paragraph':
      // Board E8: what follows the box of the link to copy stands further from it.
      return paragraph(
        sentence(block.text, block.strong),
        previous?.type === 'copy-link' ? 16 : 12,
      );
    case 'fields':
      return block.fields.map((each) => field(each, 12)).join('\n');
    case 'property-card':
      return box(
        [
          paragraph(escapeHtml(block.name), 0, CARD_NAME),
          ...block.details.map((detail) => field(detail, 4, CARD_DETAIL)),
        ].join(''),
        16,
      );
    case 'box': {
      const text = escapeHtmlWithLineBreaks(block.text);
      const inner =
        block.label === undefined ? text : `<strong>${escapeHtml(block.label)}</strong><br>${text}`;
      if (block.intro === undefined) return box(inner, 12);
      const intro = escapeHtml(block.intro);
      const label = block.strongIntro ? `<strong>${intro}</strong>` : intro;
      return `${paragraph(label, 12)}\n${box(inner, 8)}`;
    }
    case 'button':
      return button(block.label, block.url);
    case 'copy-link':
      return `${paragraph(escapeHtml(block.intro), 24, HINT)}\n${box(
        `<span class="e-muted" style="word-break:break-all;color:${light('ink-muted')}">${escapeHtml(block.url)}</span>`,
        8,
      )}`;
    case 'deadline':
      return paragraph(escapeHtml(block.text), 16, DEADLINE);
    case 'section':
      return sectionHeading(block.title);
    case 'showing':
      return paragraph(
        `${escapeHtml(block.text)} ${phraseLink(block.link.label, block.link.url)}`,
        4,
        SHOWING,
      );
  }
}

/** Each block as markup, the items of a list together in one table. */
function blocksHtml(blocks: readonly Block[]): string[] {
  const parts: string[] = [];
  let rows: string[] = [];
  blocks.forEach((block, index) => {
    if (block.type !== 'property-item') {
      parts.push(blockHtml(block, blocks[index - 1]));
      return;
    }
    const next = blocks[index + 1]?.type;
    // A line under an item parts it from the next one, and from what says the list goes on.
    rows.push(itemRow(block, next === 'property-item' || next === 'showing'));
    if (next !== 'property-item') {
      parts.push(itemList(rows));
      rows = [];
    }
  });
  return parts;
}

/** The brand as text under the amber line: an e-mail carries no image. */
function brand(): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px"><tr><td class="e-brand" style="border-top:3px solid ${light('accent')};padding:8px 0 0;font-size:16px;line-height:24px;font-weight:700;color:${light('primary')}">${escapeHtml(BRAND_TEXT.strong)} <span class="e-muted" style="font-weight:500;color:${light('ink-muted')}">${escapeHtml(BRAND_TEXT.rest)}</span></td></tr></table>`;
}

/** A sentence of the footer, or the phrase that is the link to a page of the site. */
function footerLine(line: string | PageLink): string {
  if (typeof line === 'string') return escapeHtml(line);
  return phraseLink(line.label, line.url);
}

function footerHtml(lines: EmailContent['footer']): string {
  if (lines.length === 0) return '';
  const paragraphs = lines
    .map((line, index) => paragraph(footerLine(line), index === 0 ? 0 : 8, FOOTER))
    .join('\n');
  return `<div class="e-rule" style="margin:32px 0 0;padding:16px 0 0;border-top:1px solid ${light('line')}">\n${paragraphs}\n</div>`;
}

export function renderHtml(content: EmailContent): string {
  const headingColour: EmailColour = content.tone === 'alert' ? 'error' : 'ink';
  const headingClass = content.tone === 'alert' ? 'e-error' : 'e-ink';
  const shown = content.blocks.filter((block) => block.only !== 'text');
  const inside = [
    brand(),
    `<h1 class="${headingClass}" style="margin:0;font-size:24px;line-height:32px;font-weight:700;color:${light(headingColour)}">${escapeHtml(content.heading)}</h1>`,
    ...blocksHtml(shown),
    footerHtml(content.footer),
  ]
    .filter(Boolean)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(content.subject)}</title>
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){
${DARK_STYLES}
}
</style>
</head>
<body class="e-bg" style="margin:0;padding:0;background:${light('bg')}">
<table class="e-bg" role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${light('bg')}" style="border-collapse:collapse;width:100%;background:${light('bg')};font-family:${FONT};color:${light('ink')}"><tr><td align="center" style="padding:20px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table class="e-card" role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${light('surface')}" style="border-collapse:separate;width:100%;max-width:600px;background:${light('surface')};border:1px solid ${light('line')};border-radius:10px"><tr><td align="left" style="padding:24px 20px">
${inside}
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>
`;
}
