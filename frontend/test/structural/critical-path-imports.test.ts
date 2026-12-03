// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// SPEC-003 BR-003-06/07 (#145): search results and the property page are usable within 2 s on a
// mid-range phone (CPU 4x). Their time to interactive is the JavaScript every page downloads,
// parses and runs before hydration, so what reaches that bundle is held here, statically:
//
// - the full `zod` build (about 110 kB of script) stays out of the browser's first load: modules
//   the browser runs on these pages validate with `zod/mini`, the same checks in a tree-shakable
//   form. The rest of the app may use `zod` (forms, admin pages): those load on their own routes.
// - the date pickers (`@mui/x-date-pickers`, about 245 kB) load only when a dialog that shows one
//   opens: they are imported through `next/dynamic`, never statically.
// - the Sentry SDK (about 80 kB gzipped) is imported dynamically, once the page is idle
//   (lib/report-client-error.ts): error reporting must not delay the first interaction.
//
// "Reaches the browser" is the static import graph from the entries below, from the first
// `'use client'` module on: a server module's imports stay on the server unless a client module
// imports them too. Dynamic `import()` (next/dynamic) is a separate chunk and is not followed.
const ROOT = join(import.meta.dirname, '../..');

const ENTRIES = [
  'instrumentation-client.ts',
  'app/layout.tsx',
  'app/(shell)/layout.tsx',
  'app/(shell)/search/page.tsx',
  'app/(shell)/auction/[code]/page.tsx',
  'app/(shell)/auction/[code]/error.tsx',
  'app/(shell)/auction/[code]/not-found.tsx',
];

/** Packages that must not be in the first load of the measured pages. */
const FORBIDDEN: { test: (specifier: string) => boolean; why: string }[] = [
  { test: (s) => s === 'zod' || s === 'zod/v4', why: "use 'zod/mini' on the client" },
  {
    test: (s) => s.startsWith('@sentry/'),
    why: 'load Sentry through lib/report-client-error.ts',
  },
  {
    test: (s) => s.startsWith('@mui/x-date-pickers'),
    why: 'load the date field with next/dynamic',
  },
];

const USE_CLIENT = /^(?:\s*\/\/[^\n]*\n|\s*\/\*[\s\S]*?\*\/)*\s*['"]use client['"]/;
// Static imports and re-exports, with or without bindings; `import type` / `export type` are erased.
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/gm;

function resolveLocal(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith('@/')) base = join(ROOT, specifier.slice(2));
  else if (specifier.startsWith('.')) base = join(dirname(from), specifier);
  else return null;
  for (const suffix of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const candidate = base + suffix;
    if (existsSync(candidate) && !candidate.endsWith('/') && /\.tsx?$/.test(candidate)) {
      return candidate;
    }
  }
  throw new Error(`cannot resolve ${specifier} from ${relative(ROOT, from)}`);
}

/** Every bare package a client module of the entries imports, with the module that imports it. */
function clientPackageImports(): { pkg: string; by: string }[] {
  const found: { pkg: string; by: string }[] = [];
  const seen = new Map<string, boolean>(); // file -> visited as client
  const visit = (file: string, client: boolean) => {
    if (seen.get(file) === true || (seen.has(file) && !client)) return;
    seen.set(file, client);
    const source = readFileSync(file, 'utf8');
    const isClient = client || USE_CLIENT.test(source);
    for (const [, specifier = ''] of source.matchAll(STATIC_IMPORT)) {
      const local = resolveLocal(file, specifier);
      if (local) visit(local, isClient);
      else if (isClient) found.push({ pkg: specifier, by: relative(ROOT, file) });
    }
  };
  for (const entry of ENTRIES) visit(join(ROOT, entry), entry === 'instrumentation-client.ts');
  return found;
}

describe('first-load JavaScript of search and the property page (#145)', () => {
  const imports = clientPackageImports();

  it('walks the client graph of the measured pages', () => {
    const importers = new Set(imports.map((entry) => entry.by));
    expect(importers).toContain('app/components/search/SearchView.tsx');
    expect(importers).toContain('app/components/auction/AuctionDetailHeader.tsx');
    expect(importers).toContain('app/components/ReminderButton.tsx');
    expect(importers).toContain('app/components/patterns/AppShell.tsx');
  });

  it.each(FORBIDDEN.map((rule) => [rule.why, rule] as const))(
    'keeps forbidden packages out: %s',
    (_why, rule) => {
      const offenders = imports
        .filter((entry) => rule.test(entry.pkg))
        .map((entry) => `${entry.by} imports ${entry.pkg}`);
      expect(offenders).toEqual([]);
    },
  );
});
