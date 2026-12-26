// SPEC-008 part L, BR-008-34: one message, two renderers. Everything done to a value is done here,
// once, so the HTML and the plain-text part cannot differ in it: a one-line value is held to one line
// (a name, a title or a subject forges no line of a message) and every url of a block or of a
// footer link must be a page of our own site. Escaping belongs to the HTML renderer. Pure
// (AR-05 spirit): no framework, no I/O.
import { singleLine } from '../../common/text/single-line.js';
import type { Block, EmailContent, Field, PageLink } from './blocks.js';
import { renderHtml } from './render-html.js';
import { renderText } from './render-text.js';
import { siteLink } from './site-link.js';

export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

const oneLineFields = (fields: readonly Field[]): Field[] =>
  fields.map(({ label, value }) => ({ label: singleLine(label), value: singleLine(value) }));

const pageLink = ({ label, url }: PageLink, siteUrl: string): PageLink => ({
  label: singleLine(label),
  url: siteLink(url, siteUrl),
});

const prepareFooter = (line: string | PageLink, siteUrl: string): string | PageLink =>
  typeof line === 'string' ? singleLine(line) : pageLink(line, siteUrl);

function prepare(block: Block, siteUrl: string): Block {
  switch (block.type) {
    case 'paragraph':
      return {
        ...block,
        text: singleLine(block.text),
        ...(block.strong === undefined
          ? {}
          : {
              strong: Object.fromEntries(
                Object.entries(block.strong).map(([name, value]) => [name, singleLine(value)]),
              ),
            }),
      };
    case 'deadline':
      return { ...block, text: singleLine(block.text) };
    case 'fields':
      return { ...block, fields: oneLineFields(block.fields) };
    case 'property-card':
      return { ...block, name: singleLine(block.name), details: oneLineFields(block.details) };
    case 'box':
      return {
        ...block,
        ...(block.intro === undefined ? {} : { intro: singleLine(block.intro) }),
        ...(block.label === undefined ? {} : { label: singleLine(block.label) }),
        // Free text (a message, a note) keeps its breaks, in one form.
        text: block.keepLineBreaks
          ? block.text.replaceAll(/\r\n|\r/g, '\n')
          : singleLine(block.text),
      };
    case 'button':
      return { ...block, label: singleLine(block.label), url: siteLink(block.url, siteUrl) };
    case 'copy-link':
      return { ...block, intro: singleLine(block.intro), url: siteLink(block.url, siteUrl) };
    case 'section':
      return { ...block, title: singleLine(block.title) };
    case 'property-item':
      return {
        ...block,
        ...(block.badge === undefined ? {} : { badge: singleLine(block.badge) }),
        name: singleLine(block.name),
        url: siteLink(block.url, siteUrl),
        changes: block.changes.map(singleLine),
        reason: singleLine(block.reason),
      };
    case 'showing':
      return { ...block, text: singleLine(block.text), link: pageLink(block.link, siteUrl) };
  }
}

/** Both parts of a message. Throws rather than link anywhere but `siteUrl`. */
export function renderEmail(content: EmailContent, siteUrl: string): RenderedEmail {
  const prepared: EmailContent = {
    ...content,
    subject: singleLine(content.subject),
    heading: singleLine(content.heading),
    blocks: content.blocks.map((block) => prepare(block, siteUrl)),
    footer: content.footer.map((line) => prepareFooter(line, siteUrl)),
  };
  return { subject: prepared.subject, html: renderHtml(prepared), text: renderText(prepared) };
}
