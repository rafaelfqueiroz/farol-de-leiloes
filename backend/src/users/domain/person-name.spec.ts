// The name rule's fitting of an outside name. Hand-computed (TS-04).
import { describe, expect, it } from 'vitest';
import { NAME_MAX_LENGTH, toPersonName } from './person-name.js';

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
});
