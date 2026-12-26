// SPEC-008 part L (board E4, choice 15): an e-mail names a property as the site does. The cases are
// one table, read by this spec and by the frontend's spec of `cardHeading`
// (frontend/test/structural/property-names.test.ts), so the two rules cannot drift apart.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type NamedProperty, propertyName } from './property-name.js';

interface Case {
  case: string;
  property: NamedProperty;
  name: string;
}

const CASES = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../test/fixtures/property-names.json'), 'utf8'),
) as Case[];

describe('propertyName', () => {
  it.each(CASES)('$case: $name', ({ property, name }) => {
    expect(propertyName(property)).toBe(name);
  });

  it('reads a property with nothing but its code', () => {
    expect(propertyName({ code: '0000000000001' })).toBe('Imóvel 0000000000001');
  });
});
