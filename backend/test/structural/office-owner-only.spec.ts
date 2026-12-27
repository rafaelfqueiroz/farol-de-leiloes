// SPEC-011 BR-011-05: what only the owner of an office may do, pinned exactly. The one check is
// `AccessContext.requireOfficeOwner()`, asked by the service that does the work, so a new owner-only
// route, or one that stops asking, is a change of this list that a reviewer sees. That a member is
// refused on each route is in test/integration/offices-changes-api.spec.ts and
// office-ownership-api.spec.ts.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';
import { parse } from './parsed-source.js';

const SRC = join(import.meta.dirname, '..', '..', 'src');

/** `<file>#<Class>.<method>`, with the route it serves. */
const OWNER_ONLY = [
  'offices/office-ownership.service.ts#OfficeOwnershipService.cancel', //  DELETE /office/owner-request
  'offices/office-ownership.service.ts#OfficeOwnershipService.dismiss', // POST …/owner-request/dismiss
  'offices/office-ownership.service.ts#OfficeOwnershipService.request', // POST   /office/owner-request
  'offices/offices.service.ts#OfficesService.removeMember', // DELETE /office/members/:id
  'offices/offices.service.ts#OfficesService.rename', //       PATCH  /office
];

/** The class methods of `source` that call `requireOfficeOwner()`. */
function ownerChecks(file: string, source: string): string[] {
  const found: string[] = [];
  const syntax = parse(file, source);
  const visit = (node: ts.Node, method: string): void => {
    const here =
      ts.isMethodDeclaration(node) && ts.isClassDeclaration(node.parent)
        ? `${node.parent.name?.text ?? '?'}.${node.name.getText(syntax)}`
        : method;
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'requireOfficeOwner'
    ) {
      found.push(`${file}#${here}`);
    }
    ts.forEachChild(node, (child) => visit(child, here));
  };
  visit(syntax, '?');
  return found;
}

describe('SPEC-011 BR-011-05: what only the owner may do is pinned', () => {
  it('is exactly the list above', () => {
    const checks = (readdirSync(SRC, { recursive: true }) as string[])
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .map((file) => ({
        file: file.split('\\').join('/'),
        source: readFileSync(join(SRC, file), 'utf8'),
      }))
      .filter(({ source }) => source.includes('requireOfficeOwner')) // parse only what may have one
      .flatMap(({ file, source }) => ownerChecks(file, source));

    expect(checks.sort()).toEqual(OWNER_ONLY);
  });

  it('the scan sees a check, and names the method around it', () => {
    const source =
      'class S { a(ctx: C) { return [1].map(() => ctx.requireOfficeOwner()); } b(ctx: C) { ctx.requireOfficeMembership(); } }';

    expect(ownerChecks('x.ts', source)).toEqual(['x.ts#S.a']);
  });
});
