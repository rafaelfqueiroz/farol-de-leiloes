// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The property page renders `app/components/auction/*` on the server. A function inside `sx`
// (`minHeight: (theme) => ...`) cannot cross to MUI's client `Box`: the page fails at runtime with
// "Functions cannot be passed directly to Client Components", which jsdom never shows. Server
// components use plain values (px numbers, spacing units) in `sx`.
const DIR = join(import.meta.dirname, '../../app/components/auction');

const serverFiles = readdirSync(DIR).filter(
  (name) =>
    name.endsWith('.tsx') &&
    !name.endsWith('.test.tsx') &&
    !readFileSync(join(DIR, name), 'utf8').trimStart().startsWith("'use client'"),
);

describe('server components of the property page', () => {
  it('has server components to check', () => {
    expect(serverFiles).toContain('AuctionDetail.tsx');
    expect(serverFiles).toContain('StatusRow.tsx');
  });

  it.each(serverFiles)('%s puts no function in sx', (name) => {
    const source = readFileSync(join(DIR, name), 'utf8');
    expect(source).not.toMatch(/sx=\{\s*\(/);
    expect(source).not.toMatch(/\w+:\s*\(\s*theme\b[^)]*\)\s*=>/);
  });
});
