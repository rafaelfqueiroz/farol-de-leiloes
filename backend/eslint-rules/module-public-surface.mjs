// AR-53: a module (a top-level folder of src/) offers the others three things: its Nest module
// files, the services and providers those modules export, and the files of its contracts/ folder.
// Everything else in it is private.
//
// A rule of our own because `no-restricted-imports` matches the text of a specifier: it can neither
// read the `exports` of a Nest module nor tell a module from a subfolder with the same name. Here
// every specifier is resolved to a file, and what is exported is read from the @Module() decorators.
//
// The rule also carries AR-09 where `no-restricted-imports` does not look: import() and
// import('…') types. The static forms stay with that core rule, which alone reports them: no import
// gets AR-09 twice, or AR-53 on top of it. The exception is a file that the core rule takes for a
// shared access/ repository by its text, and which is not one: it is reported here.
// And the rule keeps the public files clean: contracts/ holds, imports and re-exports no repository
// or schema, and a Nest module file re-exports none.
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

/** DV-10: an index file is a barrel, and stays closed even in contracts/. */
const isIndex = (target) => target.endsWith('/index');

/** AR-09: a repository or schema file, by name, or anything in a schemas/ folder. */
const isRepositoryOrSchema = (target) =>
  /\.(repository|schemas?)$/.test(target) || /\/schemas(\/|$)/.test(target);

/** The forms of import that `no-restricted-imports` does not visit. */
const unseenByCoreRule = ['ImportExpression', 'TSImportType'];

/**
 * Whether `no-restricted-imports` skips a specifier because its text ends like a shared repository
 * (the `!` patterns of eslint.config.mjs, which ignore case), whatever file it points at.
 */
const exemptByText = (specifier, sharedRepositories) => {
  const path = `/${specifier.toLowerCase().replace(/\.js$/, '')}`;
  return sharedRepositories.some((file) => path.endsWith(`/${file}`));
};

const reExports = ['ExportNamedDeclaration', 'ExportAllDeclaration'];

/** The specifier that a file imports `name` from, or undefined when it does not import it. */
const importedFrom = (program, name) =>
  program.body.find(
    (statement) =>
      statement.type === 'ImportDeclaration' &&
      statement.specifiers.some(({ local }) => local.name === name),
  )?.source.value;

/** @type {import('eslint').Rule.RuleModule} */
export const modulePublicSurface = {
  meta: {
    type: 'problem',
    docs: { description: "AR-53: import only another module's public surface." },
    messages: {
      private:
        "AR-53: '{{target}}' is private to the module '{{module}}'. From another module, " +
        'import its module, an exported service/provider, or a file in its contracts/ folder.',
      barrel:
        "DV-10/AR-53: '{{target}}' is an index file of the module '{{module}}'. Barrels hide the " +
        'import graph: import the file that declares what you need.',
      repository:
        "AR-09: '{{specifier}}' is a repository or schema of the module '{{module}}'. Never " +
        'import one from another module. Ask its exported service.',
      inContract:
        "AR-09/AR-53: '{{specifier}}' is a repository or schema. A contracts/ file is public, so it " +
        'never imports or re-exports one. Declare the type or port here instead.',
      reExported:
        "AR-09/AR-53: '{{specifier}}' is a repository or schema. A Nest module file is public: " +
        'import one to register it, never re-export it.',
      keptInContracts:
        "AR-53: '{{file}}' is a repository or schema by its name or folder. contracts/ is public and " +
        'never holds one.',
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
    const file = srcPath(context.filename);
    const [self] = file.split('/');
    const isContract = file.startsWith(`${self}/contracts/`);
    const isNestModule = file.endsWith('.module');

    const check = (node, specifier) => {
      const target = targetOf(context.filename, specifier);
      const [module] = target?.split('/') ?? [];
      if (!modules.includes(module)) return;

      if (isRepositoryOrSchema(target)) {
        const closed = module !== self && !sharedRepositories.includes(target);
        if (closed) {
          // The core rule reports the other static forms; one import gets one explanation.
          if (unseenByCoreRule.includes(node.type) || exemptByText(specifier, sharedRepositories)) {
            context.report({ node, messageId: 'repository', data: { specifier, module } });
          }
          return;
        }
        if (isContract) {
          context.report({ node, messageId: 'inContract', data: { specifier } });
          return;
        }
        if (isNestModule && reExports.includes(node.type)) {
          context.report({ node, messageId: 'reExported', data: { specifier } });
          return;
        }
      }

      if (module === self || shared.includes(module)) return;
      if (isIndex(target)) {
        context.report({ node, messageId: 'barrel', data: { target, module } });
      } else if (!isPublic(module, target)) {
        context.report({ node, messageId: 'private', data: { target, module } });
      }
    };

    // A module file imports its repositories and schemas to register them, so there only the export
    // is wrong: `import { X } from './x.repository.js'; export { X };`.
    const checkExportOf = (node, exported) => {
      if (!isNestModule || exported.type !== 'Identifier') return;
      const source = importedFrom(context.sourceCode.ast, exported.name);
      if (source && isRepositoryOrSchema(targetOf(context.filename, source) ?? '')) {
        context.report({ node, messageId: 'reExported', data: { specifier: source } });
      }
    };

    return {
      ...importVisitors(check),
      Program(node) {
        if (isContract && isRepositoryOrSchema(file)) {
          context.report({ node, messageId: 'keptInContracts', data: { file } });
        }
      },
      ExportSpecifier(node) {
        if (!node.parent.source) checkExportOf(node, node.local);
      },
      ExportDefaultDeclaration: (node) => checkExportOf(node, node.declaration),
    };
  },
};
