// SPEC-011 BR-011-43: what `npm run offices:pass-ownership` starts in production. Its dry run writes
// nothing only on the connection that creates no collection and no index, and the environment is
// validated like the API's (AR-41). The integration specs start PassOwnershipModule on a connection of
// their own, because ConfigModule reads the environment at import, so the root module is checked on its
// source.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';
import { parse } from './parsed-source.js';

const FOLDER = join(import.meta.dirname, '..', '..', 'src', 'offices', 'pass-ownership');
const read = (file: string) => parse(file, readFileSync(join(FOLDER, file), 'utf8'));

/** The text of each entry of `imports` in the @Module() of the file, on one line and with no comment. */
function moduleImports(syntax: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(syntax) === 'imports' &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      const entries = node.initializer.elements.map((entry) => entry.getText(syntax));
      found.push(...entries.map((text) => text.replace(/\s+/g, ' ')));
    }
    ts.forEachChild(node, visit);
  };
  visit(syntax);
  return found;
}

describe('the module that offices:pass-ownership starts', () => {
  it('validates the environment, connects without creating anything, and loads the command', () => {
    expect(moduleImports(read('pass-ownership-root.module.ts'))).toEqual([
      'ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv })',
      'MongooseModule.forRootAsync(MONGOOSE_READ_ONLY_START_OPTIONS)',
      'PassOwnershipModule',
    ]);
  });

  it('is the one that run.ts starts', () => {
    expect(read('run.ts').text).toContain(
      'NestFactory.createApplicationContext(PassOwnershipRootModule,',
    );
  });
});
