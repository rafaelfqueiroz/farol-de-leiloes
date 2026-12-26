// AR-54: a module imports only from its own layer or a layer below it. A local ESLint rule
// (eslint-rules/) carries the direction; this runs the project's real configuration on virtual
// files. The layer of each module and the cycles are module-layers.spec.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import { join } from 'path';
import { ESLint } from 'eslint';

const BACKEND = join(import.meta.dirname, '..', '..');
const FEATURE = 'src/favorites/virtual-probe.ts';
const PLATFORM = 'src/users/virtual-probe.ts';
const SHARED = 'src/common/virtual-probe.ts';

// The probe files do not exist, so type information is switched off; the import rules need none.
const eslint = new ESLint({
  cwd: BACKEND,
  overrideConfig: {
    languageOptions: { parserOptions: { projectService: false } },
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
});

async function ar54(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(BACKEND, filePath) });
  if (!result || result.fatalErrorCount > 0) throw new Error(`the probe did not lint: ${filePath}`);
  return result.messages.map((message) => message.message).filter((text) => text.includes('AR-54'));
}

const importOf = (specifier: string) => `import { X } from '${specifier}';\nexport const y = X;\n`;
const importTypeOf = (specifier: string) =>
  `import type { X } from '${specifier}';\nexport type Y = X;\n`;

describe('AR-54: the direction of imports between layers', () => {
  // Loading the configuration is the slow part; it happens once, outside the first case.
  beforeAll(async () => {
    await eslint.calculateConfigForFile(join(BACKEND, FEATURE));
  });

  it.each([
    ['Shared → Platform', SHARED, '../users/users.module.js'],
    ['Shared → Platform (access/, which AR-53 opens)', SHARED, '../access/isolation-mark.js'],
    ['Shared → Features', SHARED, '../auctions/auctions.module.js'],
    ['Platform → Features', PLATFORM, '../auctions/auctions.module.js'],
    ['Platform → Features, a contracts/ file', PLATFORM, '../auctions/contracts/modality.js'],
    ['Platform → Features, from src/', PLATFORM, 'src/auctions/auctions.module.js'],
  ])('reports %s', async (_what, filePath, specifier) => {
    expect(await ar54(importOf(specifier), filePath)).toHaveLength(1);
    expect(await ar54(importTypeOf(specifier), filePath)).toHaveLength(1);
  });

  it('names both modules, their layers and what to do instead', async () => {
    const [message] = await ar54(importOf('../auctions/auctions.module.js'), PLATFORM);
    expect(message).toContain("'users' (Platform)");
    expect(message).toContain("'auctions' (Features)");
    expect(message).toContain("Let 'auctions' register with 'users'");
    expect(message).toContain("implement a port that 'users' owns");
  });

  it.each([
    ['a side-effect import', "import '../auctions/auctions.module.js';"],
    ['export … from', "export { X } from '../auctions/auctions.module.js';"],
    ['export * from', "export * from '../auctions/auctions.module.js';"],
    ['import()', "export const load = () => import('../auctions/auctions.module.js');"],
    [
      'import() of a template literal',
      'export const load = () => import(`../auctions/auctions.module.js`);',
    ],
    ['an import() type', "export type Y = import('../auctions/auctions.module.js').X;"],
    ['import = require()', "import x = require('../auctions/auctions.module.js');\nexport { x };"],
  ])('sees every form of import: %s', async (_form, code) => {
    expect(await ar54(`${code}\n`, PLATFORM)).toHaveLength(1);
  });

  it.each([
    ['Features → Platform', FEATURE, '../users/users.module.js'],
    ['Features → Shared', FEATURE, '../common/clock/clock.js'],
    ['Platform → Shared', PLATFORM, '../config/env.schema.js'],
    ['Features → Features', FEATURE, '../auctions/auctions.module.js'],
    ['Platform → Platform', PLATFORM, '../auth/auth.module.js'],
    ['Shared → Shared', SHARED, '../config/env.schema.js'],
    ['an import inside the module', PLATFORM, './users.service.js'],
    ['a package', SHARED, '@nestjs/common'],
    ['a root file of src/ (outside AR-54)', PLATFORM, '../app.setup.js'],
    ['a subfolder named like a higher module', PLATFORM, './auctions/anything.js'],
  ])('allows %s', async (_what, filePath, specifier) => {
    expect(await ar54(importOf(specifier), filePath)).toEqual([]);
    expect(await ar54(importTypeOf(specifier), filePath)).toEqual([]);
  });

  // The limit of a lint: with an expression, the file is only known at run time.
  it('does not report a template literal with an expression', async () => {
    const code = 'export const load = (f: string) => import(`../auctions/${f}.js`);\n';
    expect(await ar54(code, PLATFORM)).toEqual([]);
  });

  it('leaves out the composition root and the specs', async () => {
    const code = importOf('../auctions/auctions.module.js');
    expect(await ar54(code, 'src/users/virtual-probe.spec.ts')).toEqual([]);
    expect(await ar54(importOf('./auctions/auctions.module.js'), 'src/virtual-probe.ts')).toEqual(
      [],
    );
  });
});
