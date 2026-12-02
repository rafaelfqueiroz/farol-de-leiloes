// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// SPEC-003 BR-003-08, TS-22: the fixture auctions the E2E stack's seed writes
// (backend/scripts/reference-workload/catalog.ts, FIXTURE_AUCTIONS) are repeated in
// e2e/support/accounts.ts so the specs can open them. The two lists are plain literals, read here as
// text: a fixture added, renamed or recoded on one side only fails the build instead of an E2E run
// that opens a page the seed never wrote.
const backendCatalog = resolve(
  import.meta.dirname,
  '../../../backend/scripts/reference-workload/catalog.ts',
);
const e2eSupport = resolve(import.meta.dirname, '../../e2e/support/accounts.ts');

/** The `NAME: 'code'` entries of `export const FIXTURE_AUCTIONS = { ... }`, comments removed. */
function fixtureAuctions(file: string): Record<string, string> {
  const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const body = /export const FIXTURE_AUCTIONS = \{([\s\S]*?)\}\s*as const/.exec(source)?.[1];
  if (body === undefined) throw new Error(`FIXTURE_AUCTIONS not found in ${file}`);
  const entries = [...body.replace(/\/\/.*$/gm, '').matchAll(/(\w+)\s*:\s*('\d+'|\w+)\s*,/g)].map(
    ([, name, value]) => {
      if (name === undefined || value === undefined) throw new Error('unreachable');
      // A value that is an identifier (BRASILIA_TEN_AM_AUCTION) is a const of the same file.
      const literal = value.startsWith("'")
        ? value
        : new RegExp(`const ${value}\\s*=\\s*('\\d+')`).exec(source)?.[1];
      if (literal === undefined) throw new Error(`${name}: ${value} is not a code literal`);
      return [name, literal.slice(1, -1)] as const;
    },
  );
  return Object.fromEntries(entries);
}

describe('FIXTURE_AUCTIONS: the seed and the E2E support file agree (TS-22)', () => {
  const seeded = fixtureAuctions(backendCatalog);
  const repeated = fixtureAuctions(e2eSupport);

  it('reads both lists', () => {
    expect(Object.keys(seeded).length).toBeGreaterThanOrEqual(8);
    expect(seeded.BRASILIA_TEN_AM).toBe('9000000000001');
    expect(repeated.BRASILIA_TEN_AM).toBe('9000000000001');
  });

  it('names the same fixtures with the same codes', () => {
    expect(repeated).toEqual(seeded);
  });

  it('keeps every code in the reserved 9... range, which no generated code uses', () => {
    for (const code of Object.values(seeded)) expect(code).toMatch(/^9\d{12}$/);
  });
});
