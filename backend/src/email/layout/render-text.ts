// SPEC-008 part L: the plain-text part, as the boards write it. Takes a message already prepared by
// render-email.ts (values held to one line, links checked).
import { fill } from '../fill-text.js';
import type { Block, EmailContent } from './blocks.js';

interface Chunk {
  readonly text: string;
  /** Goes on the next line of the chunk before it, with no blank line between. */
  readonly attached?: boolean;
}

function chunkOf(block: Block): Chunk | null {
  switch (block.type) {
    case 'paragraph':
      return { text: fill(block.text, block.strong ?? {}) };
    case 'deadline':
      return { text: block.text };
    case 'fields':
      return { text: block.fields.map(({ label, value }) => `${label} ${value}`).join('\n') };
    case 'box':
      return { text: block.intro === undefined ? block.text : `${block.intro}\n${block.text}` };
    case 'button':
      // A bare address follows the sentence that introduces it.
      return block.textForm === 'labelled'
        ? { text: `${block.label}: ${block.url}` }
        : { text: block.url, attached: true };
    case 'copy-link':
      return null; // the button's address is already there to copy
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
  if (content.footer.length > 0) chunks.push({ text: content.footer.join('\n') });
  return (
    chunks.reduce(
      (message, chunk) => `${message}${chunk.attached ? '\n' : '\n\n'}${chunk.text}`,
      content.heading,
    ) + '\n'
  );
}
