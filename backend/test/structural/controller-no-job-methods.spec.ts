// AR-12 / SPEC-009 (security review of #186): the repository methods that work across accounts or
// owners, or are the platform's own (the support outbox's claim, the purge, the cross-account reads),
// are named for it: `...ByJob`, `...ForJob`, `...AcrossAccounts`, `...AcrossOwners`. A request handler
// must never call one, and a controller never touches a repository at all: it calls its service
// (AR-07, AR-08). Nor does it touch a store of access/relationships/ (SPEC-011), a service whose
// methods take a raw office or account id. Source-level, over the AST of every controller of src/.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join, sep } from 'path';
import * as ts from 'typescript';

const SRC = join(import.meta.dirname, '..', '..', 'src');
const MARKED = /(ByJob|ForJob|AcrossAccounts|AcrossOwners)$/;

/**
 * A repository, a service that exists only for jobs (`*-job-reader`, `*-job-writer`), or a store of
 * access/relationships/. Other `*.store` files are not closed: auth.controller.ts takes a type from one.
 */
const CLOSED = /(\.repository|-job-(reader|writer)\.service|\/relationships\/[^/]+\.store)(\.js)?$/;

/** What a controller's source does that it must not: imports a closed file, or calls a marked method. */
function controllerViolations(file: string, source: string): string[] {
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const at = (node: ts.Node) =>
    syntax.getLineAndCharacterOfPosition(node.getStart(syntax)).line + 1;
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      CLOSED.test(node.moduleSpecifier.text)
    ) {
      found.push(`${file}:${at(node)} imports ${node.moduleSpecifier.text}`);
    }
    if (ts.isPropertyAccessExpression(node) && MARKED.test(node.name.text)) {
      found.push(`${file}:${at(node)} uses .${node.name.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(syntax);
  return found;
}

describe('AR-12: no controller reaches a job-only or across-accounts repository method', () => {
  const controllers = (readdirSync(SRC, { recursive: true }) as string[]).filter(
    (file) => file.endsWith('.controller.ts') && !file.endsWith('.spec.ts'),
  );

  it('finds the controllers (the check is not looking at nothing), the support ones included', () => {
    const names = controllers.map((file) => file.split(sep).join('/'));
    expect(names).toEqual(
      expect.arrayContaining([
        'support/support.controller.ts',
        'support/support-contact.controller.ts',
      ]),
    );
  });

  it('none imports a closed file or calls a ...ByJob / ...ForJob / ...AcrossAccounts / ...AcrossOwners method', () => {
    const offenders = controllers.flatMap((file) =>
      controllerViolations(file, readFileSync(join(SRC, file), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });

  it('can fail: it flags a controller that does either', () => {
    const bad = [
      "import { SupportRequestsRepository } from './support-requests.repository.js';",
      'class C { constructor(private readonly r: R) {} go() { return this.r.claimDeliveryByJob(); } }',
      'class D { go() { return this.r.findByIdAcrossAccounts(); } }',
    ].join('\n');

    expect(controllerViolations('bad.controller.ts', bad)).toEqual([
      'bad.controller.ts:1 imports ./support-requests.repository.js',
      'bad.controller.ts:2 uses .claimDeliveryByJob',
      'bad.controller.ts:3 uses .findByIdAcrossAccounts',
    ]);
  });

  it('can fail: it flags a controller that reads or writes across offices (SPEC-011)', () => {
    const bad = [
      "import { OfficeMembershipsStore } from '../access/relationships/office-memberships.store.js';",
      'class C { go(id: string) { return this.r.namesAcrossOwners([id]); } }',
      'class D { go(id: string) { return this.r.findOfAccountAcrossOwners(id); } }',
    ].join('\n');

    expect(controllerViolations('bad.controller.ts', bad)).toEqual([
      'bad.controller.ts:1 imports ../access/relationships/office-memberships.store.js',
      'bad.controller.ts:2 uses .namesAcrossOwners',
      'bad.controller.ts:3 uses .findOfAccountAcrossOwners',
    ]);
  });

  it('can fail: it flags a controller that imports a job-only writer', () => {
    const bad =
      "import { SavedFilterAlertsJobWriter } from '../saved-filters/saved-filter-alerts-job-writer.service.js';";

    expect(controllerViolations('bad.controller.ts', bad)).toEqual([
      'bad.controller.ts:1 imports ../saved-filters/saved-filter-alerts-job-writer.service.js',
    ]);
  });

  it('can fail: it flags a controller that imports a job-only reader', () => {
    const bad =
      "import { FavoritesJobReader } from '../favorites/favorites-job-reader.service.js';";

    expect(controllerViolations('bad.controller.ts', bad)).toEqual([
      'bad.controller.ts:1 imports ../favorites/favorites-job-reader.service.js',
    ]);
  });

  it('the support repository names every cross-account or platform method with the marker', () => {
    const source = readFileSync(join(SRC, 'support/support-requests.repository.ts'), 'utf8');
    const syntax = ts.createSourceFile('r.ts', source, ts.ScriptTarget.Latest, true);
    const publicMethods: string[] = [];
    syntax.forEachChild(function visit(node) {
      if (ts.isClassDeclaration(node)) {
        for (const member of node.members) {
          const modifiers = ts.canHaveModifiers(member) ? (ts.getModifiers(member) ?? []) : [];
          const isPublic = !modifiers.some(
            (modifier) =>
              modifier.kind === ts.SyntaxKind.PrivateKeyword ||
              modifier.kind === ts.SyntaxKind.ProtectedKeyword,
          );
          if (ts.isMethodDeclaration(member) && isPublic)
            publicMethods.push(member.name.getText(syntax));
        }
      }
      ts.forEachChild(node, visit);
    });

    // Everything that takes no AccessContext is marked; what takes one is the requester's own.
    expect(publicMethods.filter((name) => MARKED.test(name)).sort()).toEqual([
      'claimDeliveryByJob',
      'closeAcrossAccounts', // SPEC-009 BR-009-12: the admin's close
      'findByIdAcrossAccounts',
      'markMailSettledByJob',
      'pageAcrossAccounts', // SPEC-009 BR-009-12: the admin's queue
      'purgeAccountByJob',
      'releaseClaimByJob',
    ]);
    expect(publicMethods.filter((name) => !MARKED.test(name)).sort()).toEqual([
      'createFor',
      'findAllForExport',
      'markDataAccessWithdrawn',
      'pageOf',
    ]);
  });
  /** The public methods of the classes of one source file, with their parameter names. */
  function publicMethodsOf(file: string): { name: string; parameters: string[] }[] {
    const source = readFileSync(join(SRC, file), 'utf8');
    const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const methods: { name: string; parameters: string[] }[] = [];
    syntax.forEachChild(function visit(node) {
      if (ts.isClassDeclaration(node)) {
        for (const member of node.members) {
          const modifiers = ts.canHaveModifiers(member) ? (ts.getModifiers(member) ?? []) : [];
          const isPublic = !modifiers.some(
            (modifier) =>
              modifier.kind === ts.SyntaxKind.PrivateKeyword ||
              modifier.kind === ts.SyntaxKind.ProtectedKeyword,
          );
          if (!ts.isMethodDeclaration(member) || !isPublic) continue;
          methods.push({
            name: member.name.getText(syntax),
            parameters: member.parameters.map((parameter) => parameter.name.getText(syntax)),
          });
        }
      }
      ts.forEachChild(node, visit);
    });
    return methods;
  }

  it('AR-12: every public method of NotificationEligibilityService that takes a raw account id carries the marker', () => {
    const byAccount = publicMethodsOf('notifications/notification-eligibility.service.ts').filter(
      (method) => method.parameters.some((name) => /^(accountId|userId)$/.test(name)),
    );

    expect(byAccount.length).toBeGreaterThan(0); // the check is not looking at nothing
    expect(byAccount.filter((method) => !MARKED.test(method.name))).toEqual([]);
  });

  it('AR-12: every public method of NotificationLogService that takes a raw account id carries the marker', () => {
    const byAccount = publicMethodsOf('reminders/notification-log.service.ts').filter((method) =>
      method.parameters.some((name) => /^(accountId|userId)$/.test(name)),
    );

    expect(byAccount.length).toBeGreaterThan(0); // the check is not looking at nothing
    expect(byAccount.filter((method) => !MARKED.test(method.name))).toEqual([]);
  });

  // SPEC-008: the digest's readers exist for a job only, so every public method carries the marker,
  // whether it takes an account id or pages across accounts.
  it.each([
    ['favorites/favorites-job-reader.service.ts', ['findOfAccountByJob', 'pageAccountIdsByJob']],
    [
      'saved-filters/saved-filters-job-reader.service.ts',
      ['findAlertFiltersOfAccountByJob', 'pageAccountIdsByJob'],
    ],
  ])('AR-12: every public method of %s is marked as a job’s', (file, expected) => {
    const names = publicMethodsOf(file).map((method) => method.name);

    expect(names.sort()).toEqual(expected);
    expect(names.filter((name) => !MARKED.test(name))).toEqual([]);
  });
});
