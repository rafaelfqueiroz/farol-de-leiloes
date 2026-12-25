// SPEC-008 BR-008-34: how a value goes into a sentence of the e-mail text file.
import { describe, expect, it } from 'vitest';
import { fill } from './fill-text.js';

describe('fill', () => {
  it('puts each value in its place', () => {
    expect(fill('{a} e {b}, de novo {a}', { a: 'um', b: 'dois' })).toBe('um e dois, de novo um');
  });

  it('never reads a value for placeholders, and leaves one it has no value for', () => {
    expect(fill('{a} {outro}', { a: '{b}', b: 'nunca' })).toBe('{b} {outro}');
  });
});
