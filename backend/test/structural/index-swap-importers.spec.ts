// SPEC-002 BR-002-27 / AR-30, AR-15: `src/migrations/index-swap.ts` is allowlisted for `dropIndex`
// (admin-access-append-only.spec.ts, DROP_INDEX_ALLOWED) because migrations replace and drop indexes
// through it. Its helpers (`replaceIndexBuildFirst`, `dropIndexIfPresent`) would let any other file
// in src/ drop an index, the two append-only collections' included, without a `dropIndex` of its
// own: so only a migration (`src/migrations/*.migration.ts`) and the helper's own spec may name the
// module. Any string that names it counts (a static or dynamic import, an export from, a require),
// so the check does not depend on how it is imported.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join, sep } from 'path';
import * as ts from 'typescript';
import { parse } from './parsed-source.js';

const SRC = join(import.meta.dirname, '..', '..', 'src');
const MODULE = /(^|\/)index-swap(\.js|\.ts)?$/;
const ALLOWED = (file: string) =>
  /^migrations\/[^/]+\.migration\.ts$/.test(file) || file === 'migrations/index-swap.spec.ts';

/** The places `file` (relative to src/, `/`-separated) names the index-swap module, if it may not. */
export function indexSwapImports(file: string, source: string): string[] {
  if (ALLOWED(file) || file === 'migrations/index-swap.ts') return [];
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      MODULE.test(node.text)
    ) {
      const { line } = node.getSourceFile().getLineAndCharacterOfPosition(node.getStart());
      found.push(`${file}:${line + 1} ${node.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file, source));
  return found;
}

describe('only migrations reach the index-swap helpers (BR-002-27, AR-30)', () => {
  // Parsing every file of src/ takes seconds on a loaded CI runner: done once, at collection (as
  // the other whole-tree structural specs do), so no test timeout counts it.
  const files = (readdirSync(SRC, { recursive: true }) as string[])
    .filter((file) => file.endsWith('.ts'))
    .map((file) => file.split(sep).join('/'));
  const offenders = files.flatMap((file) =>
    indexSwapImports(file, readFileSync(join(SRC, file), 'utf8')),
  );

  it('no file of src/ but a migration names the module', () => {
    expect(offenders).toEqual([]);
    // the allowlist is not stale: the helper and its migrations exist
    expect(files).toContain('migrations/index-swap.ts');
    expect(files).toContain('migrations/0019-spec-007-contract.migration.ts');
  });

  describe('detection', () => {
    it.each([
      ["import { dropIndexIfPresent } from '../migrations/index-swap.js';", 1],
      ["export { replaceIndexBuildFirst } from '../migrations/index-swap.js';", 1],
      ["const swap = await import('../migrations/index-swap.js');", 1],
      ['const swap = await import(`../migrations/index-swap.js`);', 1],
      ["const swap = require('../migrations/index-swap');", 1],
      ["import type { NamedIndex } from './index-swap.js';", 1],
    ])('flags a service file that names it: %s', (source, count) => {
      expect(indexSwapImports('reminders/reminders.service.ts', source)).toHaveLength(count);
    });

    it('allows a migration and the helper’s own spec; ignores other modules', () => {
      const source = "import { dropIndexIfPresent } from './index-swap.js';";
      expect(indexSwapImports('migrations/0020-something.migration.ts', source)).toEqual([]);
      expect(indexSwapImports('migrations/index-swap.spec.ts', source)).toEqual([]);
      // a migration's unit spec is not a migration
      expect(
        indexSwapImports('migrations/0019-spec-007-contract.migration.spec.ts', source),
      ).toHaveLength(1);
      expect(
        indexSwapImports('reminders/x.ts', "import { a } from '../migrations/index-swapper.js';"),
      ).toEqual([]);
    });
  });
});
