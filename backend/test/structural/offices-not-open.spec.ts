// SPEC-011 (#11): offices are built closed. Until the PR that opens them, production binds the
// defaults that know no office, no member and no membership, so nothing built meanwhile changes
// what an account may do. That PR changes this list and binds the real sources.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';
import { parse } from './parsed-source.js';

const SRC = join(import.meta.dirname, '..', '..', 'src');

/** `<file>: <token> = <how> <what>`, exactly: the defaults that fail closed. */
const BINDINGS = [
  'access/access.module.ts: MEMBERSHIP_SOURCE = useClass NoMembershipSource',
  'admin-accounts/admin-accounts.module.ts: ACCOUNT_OFFICES_SOURCE = useClass NoAccountOfficesSource',
  'subscriptions/subscriptions.module.ts: OFFICE_MEMBERS_SOURCE = useClass NoOfficeMembersSource',
];
const TOKENS = ['MEMBERSHIP_SOURCE', 'OFFICE_MEMBERS_SOURCE', 'ACCOUNT_OFFICES_SOURCE'];

/** Every `{ provide: TOKEN, use…: X }` of the tokens above in `source`. */
function bindingsIn(file: string, source: string): string[] {
  const syntax = parse(file, source);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const properties = new Map(
        node.properties
          .filter(ts.isPropertyAssignment)
          .map((property) => [property.name.getText(syntax), property.initializer.getText(syntax)]),
      );
      const token = properties.get('provide');
      if (token && TOKENS.includes(token)) {
        const [how, what] = [...properties].find(([name]) => name !== 'provide') ?? ['?', '?'];
        found.push(`${file}: ${token} = ${how} ${what}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(syntax);
  return found;
}

describe('SPEC-011: offices are not open yet', () => {
  it('production binds the three office sources to their defaults, and nowhere else', () => {
    const files = (readdirSync(SRC, { recursive: true }) as string[])
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .map((file) => file.split('\\').join('/'));
    const bindings = files.flatMap((file) =>
      bindingsIn(file, readFileSync(join(SRC, file), 'utf8')),
    );

    expect(bindings.sort()).toEqual(BINDINGS);
  });

  it('the scan sees a real binding', () => {
    const source =
      '@Module({ providers: [{ provide: MEMBERSHIP_SOURCE, useExisting: StoredMembershipSource }] }) class M {}';

    expect(bindingsIn('x.module.ts', source)).toEqual([
      'x.module.ts: MEMBERSHIP_SOURCE = useExisting StoredMembershipSource',
    ]);
  });
});
