// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// SPEC-009: properties of the support and account-administration screens that a later change could
// break without any single test noticing.
const root = resolve(import.meta.dirname, '../..');
const app = join(root, 'app');
const page = (...parts: string[]) => existsSync(join(app, ...parts, 'page.tsx'));
const read = (path: string) => readFileSync(path, 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|json)$/.test(name) && !/\.test\.tsx?$|test-support\.ts$/.test(name)
      ? [path]
      : [];
  });
}

const ADMIN_PAGES = [['accounts'], ['accounts', '[id]'], ['support'], ['support', '[id]']] as const;

describe('where the pages live (DESIGN.md §6)', () => {
  it('BR-009-01: /support is public, in exactly one place', () => {
    expect(page('(shell)', 'support')).toBe(true);
    expect(page('(shell)', '(authenticated)', 'support')).toBe(false);
  });

  it.each(ADMIN_PAGES)(
    'BR-009-13: /admin/%s %s is behind the sign-in guard and the admin check',
    (...parts) => {
      const dir = ['(shell)', '(authenticated)', 'admin', ...parts].filter(Boolean) as string[];

      expect(page(...dir)).toBe(true);
      expect(read(join(app, ...dir, 'page.tsx'))).toContain('<RequireAdmin>');
    },
  );
});

const screens = [
  ...sourceFiles(join(app, 'components', 'support')),
  ...sourceFiles(join(app, 'components', 'admin')),
  join(app, 'components', 'patterns', 'PlainText.tsx'),
  join(app, 'components', 'account', 'DeactivatedAccountAlert.tsx'),
];

describe('BR-009-11, SC-20: what a person typed is never rendered as HTML', () => {
  it('has no dangerouslySetInnerHTML and writes no innerHTML: the text is React text nodes', () => {
    expect(screens.length).toBeGreaterThan(15);
    const offenders = screens
      .filter((path) =>
        /dangerouslySetInnerHTML|\.(inner|outer)HTML\s*=|insertAdjacentHTML/.test(
          read(path)
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/(^|[^:])\/\/.*$/gm, '$1'),
        ),
      )
      .map((path) => relative(root, path));
    expect(offenders).toEqual([]);
  });
});

describe('BR-009-03: the support address comes from the API alone', () => {
  it('is written nowhere in the web app', () => {
    const files = [app, join(root, 'lib'), join(root, 'messages')].flatMap(sourceFiles);

    const offenders = files
      .filter((path) => /(support|suporte)@/i.test(read(path)))
      .map((path) => relative(root, path));

    expect(offenders).toEqual([]);
  });
});

describe('SC-15: personal data stays out of addresses and storage', () => {
  it('no support or admin screen writes to storage or to the page address', () => {
    const offenders = screens
      .filter((path) =>
        /localStorage|sessionStorage|history\.(push|replace)State|router\.(push|replace)\(/.test(
          read(path).replace(/(^|[^:])\/\/.*$/gm, '$1'),
        ),
      )
      .map((path) => relative(root, path));

    expect(offenders).toEqual([]);
  });
});
