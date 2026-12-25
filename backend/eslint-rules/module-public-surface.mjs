// AR-53: a module (a top-level folder of src/) offers the others three things: its Nest module
// files, the services and providers those modules export, and the files of its contracts/ folder.
// Everything else in it is private.
//
// A rule of our own because `no-restricted-imports` matches the text of a specifier: it can neither
// read the `exports` of a Nest module nor tell a module from a subfolder with the same name. Here
// every specifier is resolved to a file, and what is exported is read from the @Module() decorators.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const BACKEND = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(BACKEND, 'src');

/** `file` as a path inside src/, with `/` and no extension: `auctions/domain/modality`. */
const srcPath = (file) =>
  relative(SRC, file)
    .replaceAll(sep, '/')
    .replace(/\.[jt]s$/, '');

/** The file a specifier written in `from` points at (as `srcPath`), or null for a package. */
function targetOf(from, specifier) {
  if (specifier.startsWith('.')) return srcPath(resolve(dirname(from), specifier));
  // tsconfig's baseUrl lets the compiler accept this form in a type-only import.
  if (specifier.startsWith('src/')) return srcPath(join(BACKEND, specifier));
  return null;
}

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

/** @type {import('eslint').Rule.RuleModule} */
export const modulePublicSurface = {
  meta: {
    type: 'problem',
    docs: { description: "AR-53: import only another module's public surface." },
    messages: {
      private:
        "AR-53: '{{target}}' is private to the module '{{module}}'. From another module, " +
        'import its module, an exported service/provider, or a file in its contracts/ folder.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          modules: { type: 'array', items: { type: 'string' } },
          shared: { type: 'array', items: { type: 'string' } },
        },
        required: ['modules', 'shared'],
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const { modules, shared } = context.options[0];
    const [self] = srcPath(context.filename).split('/');

    const check = (node, source) => {
      if (typeof source?.value !== 'string') return;
      const target = targetOf(context.filename, source.value);
      const [module] = target?.split('/') ?? [];
      if (module === self || !modules.includes(module) || shared.includes(module)) return;
      if (!isPublic(module, target)) {
        context.report({ node, messageId: 'private', data: { target, module } });
      }
    };

    return {
      ImportDeclaration: (node) => check(node, node.source),
      ExportNamedDeclaration: (node) => check(node, node.source),
      ExportAllDeclaration: (node) => check(node, node.source),
      ImportExpression: (node) => check(node, node.source),
      TSImportType: (node) => check(node, node.source),
      TSExternalModuleReference: (node) => check(node, node.expression),
    };
  },
};
