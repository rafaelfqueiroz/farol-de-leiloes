// AR-53: a module (a top-level folder of src/) offers the others three things: its Nest module
// files, the services and providers those modules export, and the files of its contracts/ folder.
// Everything else in it is private.
//
// A rule of our own because `no-restricted-imports` matches the text of a specifier: it can neither
// read the `exports` of a Nest module nor tell a module from a subfolder with the same name. Here
// every specifier is resolved to a file, and what is exported is read from the @Module() decorators.
//
// The rule also carries AR-09 where `no-restricted-imports` does not look: import() and
// import('…') types. The static forms stay with that core rule, so no import gets AR-09 twice.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { SRC, importVisitors, srcPath, targetOf } from './import-target.mjs';

/** The names in the `exports` array of the @Module() decorators of a file. */
function exportedNames(syntax) {
  const names = new Set();
  const visit = (node) => {
    if (
      ts.isDecorator(node) &&
      ts.isCallExpression(node.expression) &&
      node.expression.expression.getText(syntax) === 'Module'
    ) {
      const [options] = node.expression.arguments;
      const properties = options && ts.isObjectLiteralExpression(options) ? options.properties : [];
      for (const property of properties) {
        if (
          ts.isPropertyAssignment(property) &&
          property.name.getText(syntax) === 'exports' &&
          ts.isArrayLiteralExpression(property.initializer)
        ) {
          // Only plain names are read. Any other form stays private, so it is reported, not missed.
          for (const item of property.initializer.elements) {
            if (ts.isIdentifier(item)) names.add(item.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(syntax);
  return names;
}

/** The files (as `srcPath`) that a Nest module file imports the providers it exports from. */
function exportedFiles(moduleFile) {
  const text = readFileSync(moduleFile, 'utf8');
  const syntax = ts.createSourceFile(moduleFile, text, ts.ScriptTarget.Latest, true);
  const names = exportedNames(syntax);
  return syntax.statements.filter(ts.isImportDeclaration).flatMap((statement) => {
    const bindings = statement.importClause?.namedBindings;
    const imported = bindings && ts.isNamedImports(bindings) ? bindings.elements : [];
    const target = targetOf(moduleFile, statement.moduleSpecifier.text);
    return target && imported.some((element) => names.has(element.name.text)) ? [target] : [];
  });
}

// Read once per process: after changing an `exports` array, restart the editor's ESLint server.
const exportedByModule = new Map();
function exportedBy(module) {
  let files = exportedByModule.get(module);
  if (!files) {
    const folder = join(SRC, module);
    files = new Set(
      readdirSync(folder, { recursive: true })
        .filter((file) => file.endsWith('.module.ts'))
        .flatMap((file) => exportedFiles(join(folder, file))),
    );
    exportedByModule.set(module, files);
  }
  return files;
}

const isPublic = (module, target) =>
  target.endsWith('.module') ||
  target.startsWith(`${module}/contracts/`) ||
  exportedBy(module).has(target);

/** AR-09: a repository or schema file, by name, or anything in a schemas/ folder. */
const isRepositoryOrSchema = (target) =>
  /\.(repository|schemas?)$/.test(target) || /\/schemas(\/|$)/.test(target);

/** The forms of import that `no-restricted-imports` does not visit. */
const unseenByCoreRule = ['ImportExpression', 'TSImportType'];

/** @type {import('eslint').Rule.RuleModule} */
export const modulePublicSurface = {
  meta: {
    type: 'problem',
    docs: { description: "AR-53: import only another module's public surface." },
    messages: {
      private:
        "AR-53: '{{target}}' is private to the module '{{module}}'. From another module, " +
        'import its module, an exported service/provider, or a file in its contracts/ folder.',
      repository:
        "AR-09: '{{specifier}}' is a repository or schema of the module '{{module}}'. Never " +
        'import one from another module. Ask its exported service.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          modules: { type: 'array', items: { type: 'string' } },
          shared: { type: 'array', items: { type: 'string' } },
          sharedRepositories: { type: 'array', items: { type: 'string' } },
        },
        required: ['modules', 'shared', 'sharedRepositories'],
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const { modules, shared, sharedRepositories } = context.options[0];
    const [self] = srcPath(context.filename).split('/');

    const check = (node, specifier) => {
      const target = targetOf(context.filename, specifier);
      const [module] = target?.split('/') ?? [];
      if (module === self || !modules.includes(module)) return;
      if (
        unseenByCoreRule.includes(node.type) &&
        isRepositoryOrSchema(target) &&
        !sharedRepositories.includes(target)
      ) {
        context.report({ node, messageId: 'repository', data: { specifier, module } });
        return;
      }
      if (shared.includes(module)) return;
      if (!isPublic(module, target)) {
        context.report({ node, messageId: 'private', data: { target, module } });
      }
    };

    return importVisitors(check);
  },
};
