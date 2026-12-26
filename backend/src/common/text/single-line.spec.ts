// SPEC-009 BR-009-05: a one-line field has no line break, control or bidi character. Hand-computed (TS-04).
import { describe, expect, it } from 'vitest';
import { isOneLine, singleLine } from './single-line.js';

describe('singleLine', () => {
  it('turns every kind of line break into one space', () => {
    expect(singleLine('a\nb\r\nc\rd\u2028e\u2029f')).toBe('a b c d e f');
  });

  it('turns controls (C0, DEL, C1) and bidi marks, embeddings, overrides and isolates into spaces', () => {
    expect(
      singleLine(
        'a\u0000b\u0007c\u007Fd\u0085e\u200Ef\u200Fg\u061Ch\u202Ai\u202Bj\u202Ck\u202Dl\u202Em\u2066n\u2067o\u2068p\u2069q',
      ),
    ).toBe('a b c d e f g h i j k l m n o p q');
  });

  it('collapses runs of white space and trims the ends', () => {
    expect(singleLine('  um   dois\t\ttrês  ')).toBe('um dois três');
  });

  it('leaves plain text, accents and emoji alone, and an empty or all-unsafe text becomes empty', () => {
    expect(singleLine('Não consigo entrar 😀')).toBe('Não consigo entrar 😀');
    expect(singleLine('')).toBe('');
    expect(singleLine('\n\u202E\u0007\n')).toBe('');
  });
});

describe('isOneLine', () => {
  it.each(['\n', '\r', '\t', '\u0000', '\u007F', '\u0085', '\u2028', '\u2029', '\u202E', '\u2066'])(
    'is false for text holding %j',
    (character) => {
      // twice in a row: the answer does not depend on the call before
      expect(isOneLine(`a${character}b`)).toBe(false);
      expect(isOneLine(`a${character}b`)).toBe(false);
    },
  );

  it('is true for plain text, spaces included, and for an empty text', () => {
    expect(isOneLine('Ana  Souza 😀')).toBe(true);
    expect(isOneLine('')).toBe(true);
  });
});
