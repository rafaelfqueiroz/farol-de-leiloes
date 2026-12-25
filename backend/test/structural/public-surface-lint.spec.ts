// AR-53: what a module offers to the others is its Nest module files, the services and providers
// those modules export, and its contracts/ folder. A local ESLint rule (eslint-rules/) carries it;
// this runs the project's real configuration on virtual files, against the real modules of src/.
import { beforeAll, describe, expect, it } from 'vitest';
import { join } from 'path';
import { ESLint } from 'eslint';

const BACKEND = join(import.meta.dirname, '..', '..');
const VIRTUAL_FILE = 'src/favorites/virtual-probe.ts';

// The probe files do not exist, so type information is switched off; the import rules need none.
const eslint = new ESLint({
  cwd: BACKEND,
  overrideConfig: {
    languageOptions: { parserOptions: { projectService: false } },
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
});

async function messagesNaming(id: string, code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(BACKEND, filePath) });
  if (!result || result.fatalErrorCount > 0) throw new Error(`the probe did not lint: ${filePath}`);
  return result.messages.map((message) => message.message).filter((text) => text.includes(id));
}

/** Every message of the module-boundary rules, to show that one import gets one explanation. */
const boundary = (code: string, filePath = VIRTUAL_FILE) => messagesNaming('AR-', code, filePath);
const ar53 = (code: string, filePath = VIRTUAL_FILE) => messagesNaming('AR-53', code, filePath);
const importOf = (specifier: string) => `import { X } from '${specifier}';\nexport const y = X;\n`;

describe("AR-53: a module's public surface", () => {
  // Loading the configuration is the slow part; it happens once, outside the first case.
  beforeAll(async () => {
    await eslint.calculateConfigForFile(join(BACKEND, VIRTUAL_FILE));
  });

  it.each([
    ['a dto', '../auctions/dto/auction-response.dto.js'],
    ['a domain file', '../auctions/domain/modality.js'],
    ['a guard no module exports', '../auth/guards/confirmed-email.guard.js'],
    ['a service no module exports', '../privacy/legal-validation/launch-checklist.service.js'],
    ['a plain file at the root of the module', '../users/user-account.js'],
    ['a specifier without its extension', '../auctions/domain/modality'],
    ['a contracts/ folder that is not at the root', '../privacy/rights/contracts/x.js'],
    ['a file only named like the contracts folder', '../auctions/contracts.js'],
    ['the module folder itself', '../auctions'],
    ['a path from src/', 'src/auctions/domain/modality.js'],
  ])('reports %s of another module', async (_what, specifier) => {
    expect(await ar53(importOf(specifier))).toHaveLength(1);
  });

  it('says what to do instead', async () => {
    const [message] = await ar53(importOf('../auctions/domain/modality.js'));
    expect(message).toContain('auctions/domain/modality');
    expect(message).toContain(
      'import its module, an exported service/provider, or a file in its contracts/ folder',
    );
  });

  it.each([
    ['import type', "import type { X } from '../auctions/domain/modality.js';\nexport type Y = X;"],
    ['a side-effect import', "import '../auctions/domain/modality.js';"],
    ['export … from', "export { X } from '../auctions/domain/modality.js';"],
    ['export * from', "export * from '../auctions/domain/modality.js';"],
    ['import()', "export const load = () => import('../auctions/domain/modality.js');"],
    ['an import() type', "export type Y = import('../auctions/domain/modality.js').X;"],
    ['import = require()', "import x = require('../auctions/domain/modality.js');\nexport { x };"],
  ])('sees every form of import: %s', async (_form, code) => {
    expect(await ar53(`${code}\n`)).toHaveLength(1);
  });

  it('counts one report per import statement, from any depth', async () => {
    const code =
      "import { A } from '../../../auctions/domain/modality.js';\n" +
      "import { B } from '../../../auctions/domain/rounds.js';\nexport const c = [A, B];\n";
    expect(await ar53(code, 'src/favorites/a/domain/virtual-probe.ts')).toHaveLength(2);
  });

  it.each([
    ['a Nest module', '../auctions/auctions.module.js'],
    ['a Nest module in a subfolder', '../privacy/rights/privacy-rights.module.js'],
    ['an exported service', '../auctions/auctions.service.js'],
    ['an exported service in a subfolder', '../auctions/changes/property-change.service.js'],
    ['an exported abstract class', '../payments/payment-gateway.js'],
    ['an exported registry', '../privacy/registry/personal-data-registry.js'],
    ['an exported guard', '../privacy/legal-validation/legal-validation.guard.js'],
    ['a contracts/ file', '../auctions/contracts/modality.js'],
    ['a contracts/ file in a subfolder', '../auctions/contracts/ports/catalog.js'],
    ['common/', '../common/clock/brasilia-time.js'],
    ['config/', '../config/env.schema.js'],
    ['access/', '../access/isolation-mark.js'],
    ['the module itself', './dto/add-favorite.dto.js'],
    ['a package', '@nestjs/common'],
    // Its path names another module, but the file belongs to this one.
    ['a subfolder of this module named like another module', './auctions/domain/modality.js'],
  ])('allows %s', async (_what, specifier) => {
    expect(await ar53(importOf(specifier))).toEqual([]);
  });

  it('judges a file by its top-level folder, not by a subfolder named like another module', async () => {
    const probe = 'src/favorites/auctions/virtual-probe.ts';
    expect(await ar53(importOf('../domain/anything.js'), probe)).toEqual([]);
    expect(await ar53(importOf('../auctions/domain/modality.js'), probe)).toEqual([]);
    expect(await ar53(importOf('../../auctions/domain/modality.js'), probe)).toHaveLength(1);
  });

  it('holds shared modules to it when they import a feature module', async () => {
    const code = importOf('../auctions/domain/modality.js');
    expect(await ar53(code, 'src/common/virtual-probe.ts')).toHaveLength(1);
    expect(await ar53(code, 'src/access/virtual-probe.ts')).toHaveLength(1);
  });

  it('leaves out the composition root and the specs', async () => {
    expect(await ar53(importOf('./auctions/domain/modality.js'), 'src/virtual-probe.ts')).toEqual(
      [],
    );
    const code = importOf('../auctions/domain/modality.js');
    expect(await ar53(code, 'src/favorites/virtual-probe.spec.ts')).toEqual([]);
  });

  it('opens no repository: AR-09 still reports one its module exports', async () => {
    const code = importOf('../subscriptions/subscriptions.repository.js');
    expect(await messagesNaming('AR-09', code, VIRTUAL_FILE)).toHaveLength(1);
    // Reported once, by the rule that explains it.
    expect(await ar53(code)).toEqual([]);
  });
});

// `no-restricted-imports` visits neither import() nor import('…') types, so the local rule bans the
// repositories and schemas of other modules in those two forms. The static forms stay with the core
// rule (cross-module-lint.spec.ts), so AR-09 never reports the same import twice.
describe('AR-09: a repository or schema of another module, in the forms the core rule skips', () => {
  const callOf = (specifier: string) => `export const load = () => import('${specifier}');\n`;
  const typeOf = (specifier: string) => `export type Y = import('${specifier}').X;\n`;

  it.each([
    ['a repository its module exports', '../subscriptions/subscriptions.repository.js'],
    ['another exported repository', '../support/support-requests.repository.js'],
    ['a private repository', '../auctions/changes/property-change.repository.js'],
    ['a schema of a shared module', '../access/schemas/owner-counter.schema.js'],
    ['a file under schemas/', '../auctions/schemas/anything.js'],
    ['the schemas/ folder itself', '../users/schemas'],
    ['a .schemas file, without its extension', '../auctions/changes/property-change.schemas'],
    ['a path from src/', 'src/support/support-requests.repository.js'],
  ])('reports %s once, as import() and as a type', async (_what, specifier) => {
    for (const code of [callOf(specifier), typeOf(specifier)]) {
      const messages = await boundary(code);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain(`AR-09: '${specifier}'`);
      expect(messages[0]).toContain('Ask its exported service');
    }
  });

  it('reports it from a domain/ file and from a shared module too', async () => {
    const code = callOf('../../support/support-requests.repository.js');
    expect(await boundary(code, 'src/favorites/domain/virtual-probe.ts')).toHaveLength(1);
    const shared = await messagesNaming('AR-09', code, 'src/common/clock/virtual-probe.ts');
    expect(shared).toHaveLength(1);
  });

  it.each([
    // The access/ repositories other modules are meant to use (AR-12, AR-15).
    '../access/account-scoped.repository.js',
    '../access/owner-scoped.repository.js',
    '../access/owner-counter.repository.js',
    './favorites.repository.js',
    './schemas/favorite.schema.js',
    '../auctions/auctions.service.js',
  ])('allows %s', async (specifier) => {
    expect(await boundary(callOf(specifier))).toEqual([]);
    expect(await boundary(typeOf(specifier))).toEqual([]);
  });

  it.each([
    ['import', "import { X } from '../support/support-requests.repository.js';\nexport { X };"],
    ['export … from', "export { X } from '../support/support-requests.repository.js';"],
    [
      'import = require()',
      "import x = require('../support/support-requests.repository.js');\nexport { x };",
    ],
  ])('leaves the static form to the core rule, reported once: %s', async (_form, code) => {
    expect(await boundary(`${code}\n`)).toHaveLength(1);
  });
});

describe('a specifier written as a template literal', () => {
  it('is read like a string when it has no expressions (AR-53, AR-09)', async () => {
    expect(
      await boundary('export const a = () => import(`../auctions/domain/modality.js`);'),
    ).toEqual([expect.stringContaining('AR-53')]);
    expect(
      await boundary('export const a = () => import(`../support/support-requests.repository.js`);'),
    ).toEqual([expect.stringContaining('AR-09')]);
  });

  // The limit of a lint: with an expression, the file is only known at run time.
  it('is not reported when it has an expression, because it cannot be resolved', async () => {
    const code = 'export const a = (f: string) => import(`../auctions/domain/${f}.js`);';
    expect(await boundary(code)).toEqual([]);
  });
});
