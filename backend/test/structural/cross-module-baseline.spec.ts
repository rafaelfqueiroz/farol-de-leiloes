// AR-09: the imports of another module's repository or schema that exist today, pinned by target.
// eslint-suppressions.json stores a count per file and rule, so the lint alone would accept a
// baselined import replaced by a worse one. This compares the exact `file → specifier` pairs that
// the project's real configuration reports, suppressed or not, with the list below.
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { ESLint } from 'eslint';

const BACKEND = join(import.meta.dirname, '..', '..');

/**
 * AR-09 debt, one line per import, sorted. The list only shrinks: ask the module's exported service
 * and delete the line (then `npm run lint:prune`). Never add one, and never edit one.
 */
const IMPORTS_OF_A_FOREIGN_REPOSITORY_OR_SCHEMA: string[] = [
  'src/auth/auth.service.email-log.spec.ts → ../reminders/notification-logs.repository.js',
  'src/auth/auth.service.google.spec.ts → ../reminders/notification-logs.repository.js',
  'src/auth/auth.service.pending-signup.spec.ts → ../reminders/notification-logs.repository.js',
  'src/auth/auth.service.spec.ts → ../reminders/notification-logs.repository.js',
  'src/notifications/digest/digest-window.ts → ../../auctions/changes/property-change.repository.js',
];

/** The rules that report AR-09: the core rule, and the local one for import() and import types. */
const AR_09_RULES = ['no-restricted-imports', 'farol/module-public-surface'];

// Only these rules run, and without type information: they need none, and the scan stays fast.
const eslint = new ESLint({
  cwd: BACKEND,
  ruleFilter: ({ ruleId }) => AR_09_RULES.includes(ruleId),
  overrideConfig: {
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: { parserOptions: { projectService: false } },
  },
});

/**
 * The AR-09 reports of `source`, as if it were the text of `file`, as `file → specifier`. ESLint
 * keeps a report silenced by an inline `eslint-disable` apart, in `suppressedMessages`.
 */
async function foreignImports(file: string, source: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath: join(BACKEND, file) });
  if (!result || result.fatalErrorCount > 0) throw new Error(`${file} did not lint`);
  return [...result.messages, ...result.suppressedMessages]
    .filter(({ message }) => message.includes('AR-09'))
    .map(({ message }) => {
      // Both rules quote the specifier first.
      const specifier = /'([^']+)'/.exec(message)?.[1];
      if (!specifier) throw new Error(`no specifier in the message: ${message}`);
      return `${file} → ${specifier}`;
    });
}

/** `pairs` without one occurrence of each of `others`: a repeated import counts each time. */
function without(pairs: string[], others: string[]): string[] {
  const left = [...others];
  return pairs.filter((pair) => {
    const at = left.indexOf(pair);
    if (at !== -1) left.splice(at, 1);
    return at === -1;
  });
}

/** What differs between the imports `found` and the `known` list, one line per problem. */
function baselineProblems(found: string[], known: string[]): string[] {
  const list = 'IMPORTS_OF_A_FOREIGN_REPOSITORY_OR_SCHEMA';
  return [
    ...without(found, known).map(
      (pair) =>
        `AR-09: '${pair}' is not known debt. Ask the module's exported service; never add to ${list}.`,
    ),
    ...without(known, found).map(
      (pair) => `AR-09: '${pair}' is no longer imported: delete it from ${list}.`,
    ),
  ];
}

const modules = readdirSync(join(BACKEND, 'src'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const foreignSpecifier = new RegExp(
  `['"\`][^'"\`\\n]*\\b(${modules.join('|')})/[^'"\`\\n]*(repository|schema)`,
);

/**
 * Whether AR-09 could report `file`; the others are not linted, because linting all of src/ is what
 * costs. A specifier of another module's repository or schema names that module's folder; only in
 * the public files (contracts/ and the Nest modules) does AR-09 also judge the module's own.
 */
const mayImportOne = (file: string, source: string) =>
  foreignSpecifier.test(source) || file.includes('/contracts/') || file.endsWith('.module.ts');

const sourceFiles = () =>
  (readdirSync(join(BACKEND, 'src'), { recursive: true }) as string[])
    .map((file) => `src/${file.replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith('.ts'));

const read = (file: string) => readFileSync(join(BACKEND, file), 'utf8');

describe('AR-09: the baseline is pinned by target', () => {
  // Loading the configuration is slow; it happens once, outside the first case.
  beforeAll(async () => {
    await eslint.lintText('', { filePath: join(BACKEND, 'src/favorites/virtual-probe.ts') });
  });

  it('has no import outside the known list, and keeps the list exact', async () => {
    const found: string[] = [];
    for (const file of sourceFiles()) {
      const source = read(file);
      if (mayImportOne(file, source)) found.push(...(await foreignImports(file, source)));
    }
    expect(baselineProblems(found, IMPORTS_OF_A_FOREIGN_REPOSITORY_OR_SCHEMA)).toEqual([]);
  });

  it('keeps the known list sorted, so it is easy to read', () => {
    expect(IMPORTS_OF_A_FOREIGN_REPOSITORY_OR_SCHEMA).toEqual(
      [...IMPORTS_OF_A_FOREIGN_REPOSITORY_OR_SCHEMA].sort(),
    );
  });

  describe('in a file with one known import', () => {
    const file = 'src/notifications/digest/digest-window.ts';
    const known = [`${file} → ../../auctions/changes/property-change.repository.js`];
    const importing = (...specifiers: string[]) =>
      specifiers.map((specifier) => `import type {} from '${specifier}';\n`).join('');
    const problemsOf = async (source: string) =>
      baselineProblems(await foreignImports(file, source), known);

    it('accepts the known import', async () => {
      const source = importing('../../auctions/changes/property-change.repository.js');
      expect(await problemsOf(source)).toEqual([]);
    });

    it('reports a known import swapped for another one, the count unchanged', async () => {
      const problems = await problemsOf(importing('../../users/schemas/user.schema.js'));
      expect(problems).toHaveLength(2);
      expect(problems[0]).toContain('users/schemas/user.schema');
      expect(problems[0]).toContain('is not known debt');
      expect(problems[1]).toContain('property-change.repository.js');
      expect(problems[1]).toContain('delete it from');
    });

    it('reports a swap for an import type, which another rule reports', async () => {
      const source = "export type X = import('../../users/schemas/user.schema.js').UserEntity;\n";
      expect((await problemsOf(source))[0]).toContain('users/schemas/user.schema');
    });

    it('reports a static import that only the local rule reports', async () => {
      const problems = await problemsOf(
        importing(
          '../../auctions/changes/property-change.repository.js',
          '../../auctions/access/owner-scoped.repository.js',
        ),
      );
      expect(problems).toEqual([
        expect.stringContaining("auctions/access/owner-scoped.repository.js' is not known debt"),
      ]);
    });

    it('reports an added import, a second one of the same file included', async () => {
      const target = '../../auctions/changes/property-change.repository.js';
      expect(await problemsOf(importing(target, target))).toEqual([
        expect.stringContaining('is not known debt'),
      ]);
    });

    it('reports an added import silenced by an inline directive, which lint accepts', async () => {
      const source =
        importing('../../auctions/changes/property-change.repository.js') +
        '// eslint-disable-next-line no-restricted-imports -- probe\n' +
        importing('../../users/schemas/user.schema.js');
      const problems = await problemsOf(source);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('users/schemas/user.schema');
      expect(problems[0]).toContain('is not known debt');
    });

    it('reports a paid-off import until its line is deleted', async () => {
      expect(await problemsOf(importing())).toEqual([expect.stringContaining('delete it from')]);
    });
  });
});
