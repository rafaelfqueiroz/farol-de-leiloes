// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// SPEC-003 BR-003-06/07 (#145): search results and the property page are usable within 2 s on a
// mid-range phone (CPU 4x). Their time to interactive is the JavaScript every page downloads,
// parses and runs before hydration, so what reaches that bundle is held here, statically:
//
// - the full `zod` build (about 110 kB of script) stays out of the browser's first load: modules
//   the browser runs on these pages validate with `zod/mini`, the same checks in a tree-shakable
//   form. The rest of the app may use `zod` (forms, admin pages): those load on their own routes.
// - the date pickers (`@mui/x-date-pickers`, about 245 kB) load only when a dialog that shows one
//   opens: they are imported through `next/dynamic` with `ssr: false`, never statically.
// - the Sentry SDK (about 80 kB gzipped) is imported on the first error report
//   (lib/report-client-error.ts): error reporting must not delay the first interaction.
//
// "Reaches the browser" is the import graph from the entries below, from the first `'use client'`
// module on: a server module's imports stay on the server unless a client module imports them too.
// Static imports are followed, and so is `next/dynamic` without `ssr: false`: that component is
// rendered on the server and its chunk loads before hydration. A plain `import()` and
// `next/dynamic` with `ssr: false` load later, in a chunk of their own, and are not followed.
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
  {
    test: (s) => s === 'zod' || s === 'zod/v4' || s === 'zod/v3',
    why: "use 'zod/mini' on the client",
  },
  {
    test: (s) => s.startsWith('@sentry/'),
    why: 'load Sentry through lib/report-client-error.ts',
  },
  {
    test: (s) => s.startsWith('@mui/x-date-pickers'),
    why: 'load the date field with next/dynamic',
  },
];

/** Whether the module starts with the `'use client'` directive, after any leading comments. */
function startsWithUseClient(source: string): boolean {
  let rest = source.trimStart();
  for (;;) {
    const end = rest.startsWith('//')
      ? rest.indexOf('\n') + 1
      : rest.startsWith('/*')
        ? rest.indexOf('*/') + 2
        : -1;
    if (end < 0) return /^['"]use client['"]/.test(rest);
    if (end < 2) return false; // an unterminated comment
    rest = rest.slice(end).trimStart();
  }
}
// Static imports and re-exports, with or without bindings; `import type` / `export type` are erased.
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
// `dynamic(() => import('x'), { ...options })`. Options holding a `}` before `ssr: false` read as
// without it: the walk then follows the import, which errs on the strict side.
const NEXT_DYNAMIC = /\bdynamic\(\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)\s*(,\s*\{[^}]*)?/g;
const SSR_FALSE = /\bssr\s*:\s*false\b/;

/** What a module loads with its first render: static imports and server-rendered next/dynamic. */
function firstLoadSpecifiers(source: string): string[] {
  const specifiers = [...source.matchAll(STATIC_IMPORT)].map(([, specifier = '']) => specifier);
  for (const [, specifier = '', options = ''] of source.matchAll(NEXT_DYNAMIC)) {
    if (!SSR_FALSE.test(options)) specifiers.push(specifier);
  }
  return specifiers;
}

function resolveLocal(root: string, from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith('@/')) base = join(root, specifier.slice(2));
  else if (specifier.startsWith('.')) base = join(dirname(from), specifier);
  else return null;
  for (const suffix of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const candidate = base + suffix;
    if (existsSync(candidate) && !candidate.endsWith('/') && /\.tsx?$/.test(candidate)) {
      return candidate;
    }
  }
  throw new Error(`cannot resolve ${specifier} from ${relative(root, from)}`);
}

/** Every bare package a client module of the entries imports, with the module that imports it. */
function clientPackageImports(
  root: string,
  entries: string[],
  clientEntries: string[],
): { pkg: string; by: string }[] {
  const found: { pkg: string; by: string }[] = [];
  const seen = new Map<string, boolean>(); // file -> visited as client
  const visit = (file: string, client: boolean) => {
    if (seen.get(file) === true || (seen.has(file) && !client)) return;
    seen.set(file, client);
    const source = readFileSync(file, 'utf8');
    const isClient = client || startsWithUseClient(source);
    for (const specifier of firstLoadSpecifiers(source)) {
      const local = resolveLocal(root, file, specifier);
      if (local) visit(local, isClient);
      else if (isClient) found.push({ pkg: specifier, by: relative(root, file) });
    }
  };
  for (const entry of entries) visit(join(root, entry), clientEntries.includes(entry));
  return found;
}

describe('first-load JavaScript of search and the property page (#145)', () => {
  const imports = clientPackageImports(ROOT, ENTRIES, ['instrumentation-client.ts']);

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

// The walk itself, on a throwaway tree: what it must count as part of the first load.
describe('the critical-path walk', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'critical-path-'));
  afterAll(() => rmSync(fixture, { recursive: true, force: true }));
  const walk = (files: Record<string, string>) => {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(fixture, name), source);
    return clientPackageImports(fixture, ['page.tsx'], []).map((entry) => entry.pkg);
  };

  // A next/dynamic component without `ssr: false` is rendered on the server, and its chunk loads
  // before hydration: it is part of the first load.
  it('follows next/dynamic without ssr: false into the first load', () => {
    const pkgs = walk({
      'page.tsx': [
        "'use client';",
        "import dynamic from 'next/dynamic';",
        "const Picker = dynamic(() => import('@mui/x-date-pickers/DatePicker'));",
        "const Local = dynamic(() => import('./local'), { loading: () => null });",
      ].join('\n'),
      'local.tsx': "import { z } from 'zod';\n",
    });

    expect(pkgs).toEqual(expect.arrayContaining(['@mui/x-date-pickers/DatePicker', 'zod']));
  });

  it('leaves out next/dynamic with ssr: false and plain import() calls', () => {
    const pkgs = walk({
      'page.tsx': [
        "'use client';",
        "import dynamic from 'next/dynamic';",
        "const Picker = dynamic(() => import('@mui/x-date-pickers/DatePicker'), { ssr: false });",
        "export const later = () => import('@sentry/nextjs');",
      ].join('\n'),
    });

    expect(pkgs).toEqual(['next/dynamic']);
  });

  it("finds 'use client' after leading comments, not after code", () => {
    const pkgs = walk({
      'page.tsx': "import './a';\nimport './b';\n",
      'a.tsx': "/* a\n * b */\n// c\n'use client';\nimport 'client-pkg';\n",
      'b.tsx': "import 'server-pkg';\n'use client';\n",
    });

    expect(pkgs).toEqual(['client-pkg']);
  });
});
