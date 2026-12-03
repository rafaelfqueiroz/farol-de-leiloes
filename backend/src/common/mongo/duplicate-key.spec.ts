import { describe, expect, it } from 'vitest';
import { duplicateKeyPattern, isDuplicateKey } from './duplicate-key.js';

describe('isDuplicateKey', () => {
  it('is true for MongoDB E11000 only', () => {
    expect(isDuplicateKey({ code: 11000 })).toBe(true);
    expect(isDuplicateKey({ code: 121 })).toBe(false);
    expect(isDuplicateKey(null)).toBe(false);
    expect(isDuplicateKey('11000')).toBe(false);
  });
});

describe('duplicateKeyPattern', () => {
  it('names the index that refused the write', () => {
    expect(duplicateKeyPattern({ code: 11000, keyPattern: { userId: 1, slot: 1 } })).toEqual({
      userId: 1,
      slot: 1,
    });
  });

  it('is null when the driver names none, or the error is another one', () => {
    expect(duplicateKeyPattern({ code: 11000 })).toBeNull();
    expect(duplicateKeyPattern({ code: 1, keyPattern: { a: 1 } })).toBeNull();
  });
});
