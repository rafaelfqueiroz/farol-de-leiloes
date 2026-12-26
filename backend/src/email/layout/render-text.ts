// SPEC-008 part L: the plain-text part, as the boards write it. Takes a message already prepared by
// render-email.ts (values held to one line, links checked).
import { fill } from '../fill-text.js';
import type { Block, EmailContent, Field } from './blocks.js';

type Item = Extract<Block, { type: 'property-item' }>;

interface Chunk {
  readonly text: string;
  /** Goes on the next line of the chunk before it, with no blank line between. */
  readonly attached?: boolean;
}

/** What ends a line: the mandatory breaks of Unicode, CR LF being one. */
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/g;

/** `text` with "> " before every line, empty ones too; the text itself is left as it is. */
const quote = (text: string): string => `> ${text.replace(LINE_BREAK, '$&> ')}`;

/** A property of a section: a dash, then its lines indented under it. */
function itemLines({ badge, name, changes, reason, url }: Item): string {
  const named = badge === undefined ? name : `${badge}: ${name}`;
  return [`- ${named}`, ...[...changes, reason, url].map((line) => `  ${line}`)].join('\n');
}

const fieldLines = (fields: readonly Field[]): string[] =>
  fields.map(({ label, value }) => `${label} ${value}`);

function chunkOf(block: Block): Chunk | null {
  switch (block.type) {
    case 'paragraph':
      return { text: fill(block.text, block.strong ?? {}) };
    case 'deadline':
      return { text: block.text };
    case 'fields':
      return { text: fieldLines(block.fields).join('\n') };
    case 'property-card':
      return { text: [block.name, ...fieldLines(block.details)].join('\n') };
    case 'box': {
      const quoted = block.quoted ? quote(block.text) : block.text;
      const text = block.label === undefined ? quoted : `${block.label} ${quoted}`;
      return { text: block.intro === undefined ? text : `${block.intro}\n${text}` };
    }
    case 'button':
      // A bare address follows the sentence that introduces it.
      return block.textForm === 'labelled'
        ? { text: `${block.label}: ${block.url}` }
        : { text: block.url, attached: true };
    case 'copy-link':
      return null; // the button's address is already there to copy
    case 'section':
      return { text: block.title };
    case 'property-item':
      return { text: itemLines(block) };
    case 'showing':
      return { text: `${block.text} ${block.link.label}: ${block.link.url}` };
  }
}

export function renderText(content: EmailContent): string {
  const chunks = content.blocks
    .filter((block) => block.only !== 'html')
    .map((block) => {
      const chunk = chunkOf(block);
      return chunk && block.attached ? { ...chunk, attached: true } : chunk;
    })
    .filter((chunk) => chunk !== null);
  const footer = content.footer.map((line) =>
    typeof line === 'string' ? line : `${line.label}: ${line.url}`,
  );
  if (footer.length > 0) chunks.push({ text: footer.join('\n') });
  return (
    chunks.reduce(
      (message, chunk) => `${message}${chunk.attached ? '\n' : '\n\n'}${chunk.text}`,
      content.heading,
    ) + '\n'
  );
}
