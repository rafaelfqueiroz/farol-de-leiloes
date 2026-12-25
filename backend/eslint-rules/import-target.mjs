// What the module-boundary rules (AR-53, AR-54) share: which file an import points at, and where an
// import can be written. Every specifier is resolved to a file, so a subfolder named like a module
// is never taken for that module.
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND = fileURLToPath(new URL('..', import.meta.url));
export const SRC = join(BACKEND, 'src');

/** `file` as a path inside src/, with `/` and no extension: `auctions/domain/modality`. */
export const srcPath = (file) =>
  relative(SRC, file)
    .replaceAll(sep, '/')
    .replace(/\.[jt]s$/, '');

/** The file a specifier written in `from` points at (as `srcPath`), or null for a package. */
export function targetOf(from, specifier) {
  if (specifier.startsWith('.')) return srcPath(resolve(dirname(from), specifier));
  // tsconfig's baseUrl lets the compiler accept this form in a type-only import.
  if (specifier.startsWith('src/')) return srcPath(join(BACKEND, specifier));
  return null;
}

/** ESLint visitors that call `check(node, source)` for every form of import and re-export. */
export const importVisitors = (check) => ({
  ImportDeclaration: (node) => check(node, node.source),
  ExportNamedDeclaration: (node) => check(node, node.source),
  ExportAllDeclaration: (node) => check(node, node.source),
  ImportExpression: (node) => check(node, node.source),
  TSImportType: (node) => check(node, node.source),
  TSExternalModuleReference: (node) => check(node, node.expression),
});
