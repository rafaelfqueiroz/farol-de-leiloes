// SPEC-011 BR-011-05, SPEC-012 BR-012-11: what only the owner of an office may do, pinned exactly. The
// check is `AccessContext.requireOfficeOwner()`, or `resolveOwnedOffice()` for the office's plan, asked
// by the service that does the work, so a new owner-only route, or one that stops asking, is a change
// of this list that a reviewer sees. That a member is refused on each route is in
// test/integration/offices-changes-api.spec.ts, office-ownership-api.spec.ts and, for the plan,
// test/isolation/office-subscription.isolation.spec.ts.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';
import { parse } from './parsed-source.js';

const SRC = join(import.meta.dirname, '..', '..', 'src');

const BILLING = 'subscriptions/subscriptions-billing.service.ts#SubscriptionsBillingService';

/** `<file>#<Class>.<method>`, with the route it serves. */
const OWNER_ONLY = [
  'offices/office-ownership.service.ts#OfficeOwnershipService.cancel', //  DELETE /office/owner-request
  'offices/office-ownership.service.ts#OfficeOwnershipService.dismiss', // POST …/owner-request/dismiss
  'offices/office-ownership.service.ts#OfficeOwnershipService.request', // POST   /office/owner-request
  'offices/offices.service.ts#OfficesService.removeMember', // DELETE /office/members/:id
  'offices/offices.service.ts#OfficesService.rename', //       PATCH  /office
  // The eight routes of /office/subscription:
  `${BILLING}.billingPortal`, //  POST billing-portal
  `${BILLING}.cancel`, //         POST cancel
  `${BILLING}.changePlan`, //     POST change, before a former payer is released
  `${BILLING}.checkout`, //       POST checkout, before anything is read
  `${BILLING}.checkoutTarget`, // POST checkout, the office it is for
  `${BILLING}.invoices`, //       GET  invoices
  `${BILLING}.resolveChange`, //  POST change and POST change-preview
  `${BILLING}.undoCancel`, //     POST undo-cancel
  `${BILLING}.view`, //           GET
];
const CHECKS = ['requireOfficeOwner', 'resolveOwnedOffice'];

/** The class methods of `source` that ask for the owner. */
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
      CHECKS.includes(node.expression.name.text)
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
      .filter(({ source }) => CHECKS.some((check) => source.includes(check))) // parse only what may have one
      .flatMap(({ file, source }) => ownerChecks(file, source));

    expect(checks.sort()).toEqual(OWNER_ONLY);
  });

  it('the scan sees a check, and names the method around it', () => {
    const source =
      'class S { a(ctx: C) { return [1].map(() => ctx.requireOfficeOwner()); } b(ctx: C) { ctx.requireOfficeMembership(); } c(ctx: C) { ctx.resolveOwnedOffice(); } }';

    expect(ownerChecks('x.ts', source)).toEqual(['x.ts#S.a', 'x.ts#S.c']);
  });
});
