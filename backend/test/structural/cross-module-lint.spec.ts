// AR-09 / DV-09: another module is reached through its exported service, never its repository or
// schema. The ESLint rule carries it; this runs the project's real configuration, so a pattern
// that stops matching the ESM `.js` specifiers fails here instead of passing everything silently.
import { beforeAll, describe, expect, it } from 'vitest';
import { join } from 'path';
import { ESLint } from 'eslint';

const BACKEND = join(import.meta.dirname, '..', '..');
const VIRTUAL_FILE = 'src/favorites/virtual-probe.ts';

// The probe file does not exist, so type information is switched off; the import rules need none.
const eslint = new ESLint({
  cwd: BACKEND,
  overrideConfig: {
    languageOptions: { parserOptions: { projectService: false } },
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
});

async function ar09Messages(code: string, filePath = VIRTUAL_FILE): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(BACKEND, filePath) });
  if (!result || result.fatalErrorCount > 0) throw new Error(`the probe did not lint: ${filePath}`);
  return result.messages
    .filter((message) => message.ruleId === 'no-restricted-imports')
    .map((message) => message.message)
    .filter((message) => message.includes('AR-09'));
}

const importOf = (specifier: string) => `import { X } from '${specifier}';\nexport const y = X;\n`;
const typeImportOf = (specifier: string) =>
  `import type { X } from '${specifier}';\nexport type Y = X;\n`;

describe('AR-09: the cross-module import lint', () => {
  // Loading the configuration is the slow part; it happens once, outside the first case.
  beforeAll(async () => {
    await eslint.calculateConfigForFile(join(BACKEND, VIRTUAL_FILE));
  });

  it.each([
    '../auctions/changes/property-change.repository.js',
    '../auctions/changes/property-change.schema.js',
    '../auctions/changes/property-change.schemas.js',
    '../auctions/schemas/auction.schema.js',
    '../users/schemas',
    // A schemas/ folder at any depth of the module.
    '../auctions/importer/schemas/helper.js',
    '../auctions/importer/schemas',
    '../access/admin-access.repository.js',
  ])('reports a value import of %s', async (specifier) => {
    expect(await ar09Messages(importOf(specifier))).toHaveLength(1);
  });

  it.each([
    '../auctions/changes/property-change.repository.js',
    '../auctions/changes/property-change.schema.js',
  ])('reports a type-only import of %s', async (specifier) => {
    expect(await ar09Messages(typeImportOf(specifier))).toHaveLength(1);
  });

  it('reports it from a domain/ file too', async () => {
    const code = importOf('../../auctions/changes/property-change.repository.js');
    expect(await ar09Messages(code, 'src/favorites/domain/virtual-probe.ts')).toHaveLength(1);
  });

  it.each([
    '../auctions/auctions.service.js',
    './favorites.repository.js',
    './schemas/favorite.schema.js',
    // The access/ repositories other modules are meant to use (AR-12, AR-15).
    '../access/account-scoped.repository.js',
    '../access/owner-scoped.repository.js',
    '../access/owner-counter.repository.js',
  ])('allows %s', async (specifier) => {
    expect(await ar09Messages(importOf(specifier))).toEqual([]);
  });

  // Not the behaviour we want: the patterns read the text of a specifier, so a module's subfolder
  // must not be named like another module (ARCHITECTURE §3, AR-09). This case pins the limit; it
  // turns around when the static forms move to a rule that resolves the path.
  it("KNOWN LIMIT: wrongly reports the module's own repository in a subfolder named like another module", async () => {
    expect(await ar09Messages(importOf('./auctions/x.repository.js'))).toHaveLength(1);
  });

  // The exemption is text too. In production code the local rule reports this import
  // (public-surface-lint.spec.ts); if this rule starts to, the import would be reported twice.
  it("leaves a file named like a shared repository in another module's access/ to the local rule", async () => {
    const specifier = '../auctions/access/owner-scoped.repository.js';
    expect(await ar09Messages(importOf(specifier))).toEqual([]);
  });
});
