import { describe, expect, it } from 'vitest';
import { isAuctionCode } from './auction';

describe('isAuctionCode', () => {
  it.each(['1444400000001', '8787708003668', '1444419970935', '0000000000000'])(
    'accepts %s',
    (value) => {
      expect(isAuctionCode(value)).toBe(true);
    },
  );

  it.each([
    '',
    '.',
    '..',
    '%2e%2e',
    '../x',
    'a/b',
    'C-1',
    '12345',
    '1'.repeat(21),
    ' 1444400000001',
    undefined,
    1444400000001,
  ])('refuses %j', (value) => {
    expect(isAuctionCode(value)).toBe(false);
  });
});
