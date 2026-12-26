// The name rule (BR-001-25): its limit, the visible character it needs and the fitting of an
// outside name. Hand-computed (TS-04).
import { describe, expect, it } from 'vitest';
import {
  hasVisibleCharacter,
  isWithinNameLimit,
  NAME_MAX_LENGTH,
  toPersonName,
} from './person-name.js';

describe('isWithinNameLimit', () => {
  it.each(['a', '\u{20BB7}', '\uFE0F', '\u200D'])(
    'BR-001-25: counts every character: 120 of %j fit and 121 do not',
    (character) => {
      expect(isWithinNameLimit(character.repeat(120))).toBe(true);
      expect(isWithinNameLimit(character.repeat(121))).toBe(false);
    },
  );
});

describe('hasVisibleCharacter', () => {
  it.each(['a', '7', '.', '+', '\u674E', '\u{1F3E0}', '\u200B\u3164a'])(
    'finds one in %j',
    (name) => {
      expect(hasVisibleCharacter(name)).toBe(true);
    },
  );

  it.each(['', ' ', '\u00A0', '\u200B\u200D', '\u0301', '\u3164', '\u2800', '\u{13441}', '\uD800'])(
    'finds none in %j',
    (name) => {
      expect(hasVisibleCharacter(name)).toBe(false);
    },
  );
});

describe('toPersonName', () => {
  it('makes the name one line and trims it', () => {
    expect(toPersonName(' Ana\r\nMaria\tSouza\u0000 ')).toBe('Ana Maria Souza');
  });

  it('cuts at the limit without splitting a character or leaving a space at the end', () => {
    expect(NAME_MAX_LENGTH).toBe(120);
    expect(toPersonName('\u{20BB7}'.repeat(121))).toBe('\u{20BB7}'.repeat(120));
    expect(toPersonName(`${'a'.repeat(119)} bc`)).toBe('a'.repeat(119));
  });

  it('gives an empty text when nothing is left', () => {
    expect(toPersonName('\u0000\u202E')).toBe('');
  });

  it('gives an empty text when nothing visible is left', () => {
    expect(toPersonName('\u200B\u3164 \u2800')).toBe('');
    expect(toPersonName(`${'\u200D'.repeat(NAME_MAX_LENGTH)}Ana`)).toBe('');
  });

  it('keeps a zero-width joiner inside a name', () => {
    expect(toPersonName('\u0915\u094D\u200D\u0937')).toBe('\u0915\u094D\u200D\u0937');
  });
});
