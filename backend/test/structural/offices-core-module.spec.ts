// SPEC-011 (#11): SubscriptionsModule and AdminAccountsModule will import OfficesCoreModule, and
// AccessModule will import RelationshipsStoreModule, to bind the real sources. AuthModule →
// AccessModule → SubscriptionsModule is already a chain, and AdminAccountsModule imports AuthModule, so
// if one of the two light modules reached any of those four, that would be a cycle. A Nest module can only import what its file imports, so the check follows the imports of
// the files, type-only ones left out (they are erased).
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';
import { SRC, targetOf } from '../../eslint-rules/import-target.mjs';
import { parse } from './parsed-source.js';

/** The files (relative to src/, no extension) that `file` imports at run time. */
function runtimeImports(file: string): string[] {
  const path = join(SRC, `${file}.ts`);
  const syntax = parse(path, readFileSync(path, 'utf8'));
  return syntax.statements.filter(ts.isImportDeclaration).flatMap((statement) => {
    const clause = statement.importClause;
    const named = clause?.namedBindings;
    const onlyTypes =
      clause?.isTypeOnly === true ||
      (clause !== undefined &&
        clause.name === undefined &&
        named !== undefined &&
        ts.isNamedImports(named) &&
        named.elements.length > 0 &&
        named.elements.every((element) => element.isTypeOnly));
    if (onlyTypes || !ts.isStringLiteral(statement.moduleSpecifier)) return [];
    const target = targetOf(path, statement.moduleSpecifier.text);
    return target && existsSync(join(SRC, `${target}.ts`)) ? [target] : [];
  });
}

/** Every file reached from `file`, itself included. */
function reachedFrom(file: string): Set<string> {
  const reached = new Set<string>();
  const pending = [file];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (reached.has(next)) continue;
    reached.add(next);
    pending.push(...runtimeImports(next));
  }
  return reached;
}

const CHAIN = [
  'auth/auth.module',
  'access/access.module',
  'subscriptions/subscriptions.module',
  'admin-accounts/admin-accounts.module',
];

describe('the light modules of SPEC-011 stay out of the AuthModule chain', () => {
  it.each(['offices/offices-core.module', 'access/relationships/relationships-store.module'])(
    '%s reaches none of the modules that will import it',
    (module) => {
      const reached = reachedFrom(module);

      expect(CHAIN.filter((file) => reached.has(file))).toEqual([]);
      // The walk really follows the imports.
      expect(reached).toContain('users/users.service');
    },
  );

  it('the walk finds the chain where it exists', () => {
    expect([...reachedFrom('auth/auth.module')]).toEqual(
      expect.arrayContaining(['access/access.module', 'subscriptions/subscriptions.module']),
    );
  });
});
