// SPEC-008 part L, DS-01/DS-04: an e-mail cannot read the site's theme, so the backend keeps its own
// copy of the colours it uses. This holds the copy equal to the design tokens of the frontend.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMAIL_COLOURS } from '../../src/email/layout/colours.js';

const TOKENS = join(import.meta.dirname, '../../../frontend/app/theme/tokens.ts');

/** The light and dark value of one token, read from the frontend's source. */
function token(name: string): { light: string; dark: string } | undefined {
  const match = new RegExp(
    `^\\s+'?${name}'?: \\{ light: '(#[0-9A-F]{6})', dark: '(#[0-9A-F]{6})',`,
    'm',
  ).exec(readFileSync(TOKENS, 'utf8'));
  return match ? { light: match[1] ?? '', dark: match[2] ?? '' } : undefined;
}

describe('the colours of the e-mails', () => {
  it('are the ones the boards use', () => {
    expect(Object.keys(EMAIL_COLOURS).sort()).toEqual([
      'accent',
      'bg',
      'error',
      'ink',
      'ink-muted',
      'line',
      'on-primary',
      'primary',
      'primary-soft',
      'surface',
      'surface-muted',
      'warning',
    ]);
  });

  it.each(Object.entries(EMAIL_COLOURS))('%s equals the design token', (name, colour) => {
    expect(colour).toEqual(token(name));
  });
});
