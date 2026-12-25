// AR-12 (SPEC-008 BR-008-37): the `...ByUnsubscribeLink` methods of the preference repository take an
// account id and no request context. Their one caller is UnsubscribeService, which takes the id out
// of a token the server sealed. Source-level, over the AST of every production file of src/.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join, sep } from 'path';
import * as ts from 'typescript';
import { NotificationPreferencesRepository } from '../../src/notifications/notification-preferences.repository.js';

const SRC = join(import.meta.dirname, '..', '..', 'src');
const CALLER = 'notifications/unsubscribe.service.ts';
const MARKED = /ByUnsubscribeLink$/;

/** Where a source reads one of the marked methods off an object, by dot or by name. */
function uses(file: string, source: string): string[] {
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const name = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)
        ? node.argumentExpression.text
        : undefined;
    if (name !== undefined && MARKED.test(name)) {
      const line = syntax.getLineAndCharacterOfPosition(node.getStart(syntax)).line + 1;
      found.push(`${file}:${line} uses ${name}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(syntax);
  return found;
}

const production = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
  .map((file) => file.split(sep).join('/'));

const usesOf = (file: string) => uses(file, readFileSync(join(SRC, file), 'utf8'));

describe('AR-12: the unsubscribe link’s repository path has one caller', () => {
  it('is used by UnsubscribeService (the check is not looking at nothing)', () => {
    expect(usesOf(CALLER).length).toBeGreaterThanOrEqual(2);
  });

  it('is used by no other production file', () => {
    expect(production.filter((file) => file !== CALLER).flatMap(usesOf)).toEqual([]);
  });

  it('BR-008-37: is one read and one write, and the write only turns off', () => {
    const marked = Object.getOwnPropertyNames(NotificationPreferencesRepository.prototype)
      .filter((name) => MARKED.test(name))
      .sort();

    expect(marked).toEqual(['findAllOfAccountByUnsubscribeLink', 'turnOffByUnsubscribeLink']);
  });

  it('can fail: it flags another file that calls one, by dot or by name', () => {
    const source = `
      this.preferences.turnOffByUnsubscribeLink(id, events, change);
      repository['findAllOfAccountByUnsubscribeLink'](id);
    `;

    expect(uses('other.service.ts', source)).toHaveLength(2);
  });
});
