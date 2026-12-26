// AR-54: every module (a top-level folder of src/) belongs to one layer, and modules of the same
// layer may import each other but not in a cycle. The lint sees one file at a time, so the cycles
// are found here, on the import graph of production code. The direction between layers is the lint's
// (`farol/module-layers`, module-layers-lint.spec.ts); both read eslint-rules/module-layers.mjs.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';
import { SRC, targetOf } from '../../eslint-rules/import-target.mjs';
import { moduleLayers, type ModuleLayer } from '../../eslint-rules/module-layers.mjs';
import { parse } from './parsed-source.js';

/**
 * AR-54 debt: the imports between modules that are part of a cycle today, as `importer → imported`.
 * The list only shrinks: break a cycle and delete the lines the test names. Never add one.
 */
const IMPORTS_IN_A_CYCLE: string[] = [
  'access → auth',
  'access → users',
  'auth → access',
  'auth → email',
  'auth → privacy',
  'auth → users',
  'common → config',
  'config → common',
  'coupons → payments',
  'email → users',
  'notifications → reminders',
  'payments → subscriptions',
  'plans → payments',
  'privacy → access',
  'privacy → auth',
  'privacy → users',
  'reminders → notifications',
  'subscriptions → coupons',
  'subscriptions → payments',
  'subscriptions → plans',
  'users → access',
  'users → privacy',
];

/** Every specifier a file imports or re-exports from: the forms the lint sees too. */
function specifiersOf(file: string, source: string): string[] {
  const specifiers: string[] = [];
  const add = (node: ts.Node | undefined) => {
    if (node && ts.isStringLiteralLike(node)) specifiers.push(node.text);
  };
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier);
    else if (ts.isExternalModuleReference(node)) add(node.expression);
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  }
  visit(parse(file, source));
  return specifiers;
}

/** The import graph as sorted, unique `importer → imported` edges between modules of one layer. */
function sameLayerImports(files: Map<string, string>, layers: ModuleLayer[]): string[] {
  const layerOf = (module: string) => layers.find((layer) => layer.modules.includes(module));
  const edges = new Set<string>();
  for (const [file, source] of files) {
    const [importer = ''] = file.split('/');
    const layer = layerOf(importer);
    for (const specifier of specifiersOf(file, source)) {
      const [imported = ''] = targetOf(join(SRC, file), specifier)?.split('/') ?? [];
      if (layer && imported !== importer && layerOf(imported) === layer) {
        edges.add(`${importer} → ${imported}`);
      }
    }
  }
  return [...edges].sort();
}

const endsOf = (edge: string) => edge.split(' → ') as [string, string];

/** The groups of modules that reach each other through `edges`, each sorted; a cycle is 2 or more. */
function cyclesIn(edges: string[]): string[][] {
  const pairs = edges.map(endsOf);
  const reachableFrom = (start: string) => {
    const reached = new Set<string>();
    const pending = [start];
    for (let module = pending.pop(); module !== undefined; module = pending.pop()) {
      for (const [importer, imported] of pairs) {
        if (importer !== module || reached.has(imported)) continue;
        reached.add(imported);
        pending.push(imported);
      }
    }
    return reached;
  };
  const modules = [...new Set(pairs.flat())].sort();
  const reach = new Map(modules.map((module) => [module, reachableFrom(module)]));
  const groups = modules
    .filter((module) => reach.get(module)?.has(module))
    .map((module) =>
      modules.filter((other) => reach.get(module)?.has(other) && reach.get(other)?.has(module)),
    );
  // Every member finds the same group; keep the one found by its first member.
  return groups.filter((group, i) => groups.findIndex(([first]) => first === group[0]) === i);
}

/** What differs between the cycles in `edges` and the `known` list, one line per problem. */
function cycleProblems(edges: string[], known: string[]): string[] {
  const cycles = cyclesIn(edges);
  const cycleOf = (edge: string) =>
    cycles.find((cycle) => endsOf(edge).every((module) => cycle.includes(module)));
  const added = edges.flatMap((edge) => {
    const cycle = cycleOf(edge);
    if (!cycle || known.includes(edge)) return [];
    return [
      `AR-54: '${edge}' is in the cycle ${cycle.join(', ')} and is not known debt. Break the ` +
        'cycle: let one module implement a port the other owns, or register with it; never add to ' +
        'IMPORTS_IN_A_CYCLE.',
    ];
  });
  const stale = known
    .filter((edge) => !edges.includes(edge) || !cycleOf(edge))
    .map(
      (edge) => `AR-54: '${edge}' is no longer part of a cycle: delete it from IMPORTS_IN_A_CYCLE.`,
    );
  return [...added, ...stale];
}

/** What is wrong with the assignment of `folders` to `layers`, one line per problem. */
function assignmentProblems(folders: string[], layers: ModuleLayer[]): string[] {
  const file = 'eslint-rules/module-layers.mjs';
  const listed = [...new Set(layers.flatMap((layer) => layer.modules))];
  const layersOf = (module: string) =>
    layers.flatMap((layer) =>
      layer.modules.filter((name) => name === module).map(() => layer.name),
    );
  return [
    ...listed
      .filter((module) => layersOf(module).length > 1)
      .map((module) => {
        const names = layersOf(module);
        return `AR-54: '${module}' is in ${names.length} layers (${names.join(', ')}): keep it in one, in ${file}.`;
      }),
    ...folders
      .filter((folder) => !listed.includes(folder))
      .map((folder) => `AR-54: '${folder}' has no layer: add it to one in ${file}.`),
    ...listed
      .filter((module) => !folders.includes(module))
      .map((module) => `AR-54: '${module}' is not a folder of src/: remove it from ${file}.`),
  ];
}

const moduleFolders = () =>
  readdirSync(SRC, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

/** Production files inside a module; the root files of src/ are the composition root. */
const productionFiles = () =>
  new Map(
    (readdirSync(SRC, { recursive: true }) as string[])
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => file.includes('/') && file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .map((file) => [file, readFileSync(join(SRC, file), 'utf8')]),
  );

describe('AR-54: every module belongs to one layer', () => {
  it('assigns every folder of src/ to exactly one layer, and lists no other', () => {
    expect(assignmentProblems(moduleFolders(), moduleLayers)).toEqual([]);
  });

  it('reports a folder without a layer, a module listed twice and one that does not exist', () => {
    const layers = [
      { name: 'Low', modules: ['a', 'b'] },
      { name: 'High', modules: ['b', 'gone'] },
    ];
    expect(assignmentProblems(['a', 'b', 'new'], layers)).toEqual([
      "AR-54: 'b' is in 2 layers (Low, High): keep it in one, in eslint-rules/module-layers.mjs.",
      "AR-54: 'new' has no layer: add it to one in eslint-rules/module-layers.mjs.",
      "AR-54: 'gone' is not a folder of src/: remove it from eslint-rules/module-layers.mjs.",
    ]);
  });
});

describe('AR-54: modules of one layer do not import each other in a cycle', () => {
  it('has no cyclic import outside the known list, and keeps the list exact', () => {
    const edges = sameLayerImports(productionFiles(), moduleLayers);
    // An empty graph would pass for nothing once the list is empty too.
    expect(edges.length).toBeGreaterThan(0);
    expect(cycleProblems(edges, IMPORTS_IN_A_CYCLE)).toEqual([]);
  });

  it('keeps the known list sorted and without repeats, so it is easy to read', () => {
    expect(IMPORTS_IN_A_CYCLE).toEqual([...new Set(IMPORTS_IN_A_CYCLE)].sort());
  });
});

describe('the import graph', () => {
  const layers = [
    { name: 'Low', modules: ['a', 'b', 'c'] },
    { name: 'High', modules: ['x'] },
  ];
  const graph = (files: Record<string, string>) =>
    sameLayerImports(new Map(Object.entries(files)), layers);

  it.each([
    ['import', "import { X } from '../b/x.js';"],
    ['import type', "import type { X } from '../b/x.js';"],
    ['a side-effect import', "import '../b/x.js';"],
    ['export … from', "export { X } from '../b/x.js';"],
    ['export * from', "export * from '../b/x.js';"],
    ['import()', "const load = () => import('../b/x.js');"],
    ['an import() type', "type Y = import('../b/x.js').X;"],
    ['import = require()', "import x = require('../b/x.js');"],
    ['a path from src/', "import type { X } from 'src/b/x.js';"],
  ])('sees every form of import: %s', (_form, code) => {
    expect(graph({ 'a/one.ts': code })).toEqual(['a → b']);
  });

  it('has one edge per pair of modules, however many imports there are', () => {
    const code = "import { X } from '../b/x.js';\nimport { Y } from '../b/y.js';";
    expect(graph({ 'a/one.ts': code, 'a/two.ts': code })).toEqual(['a → b']);
  });

  it('leaves out the module itself, other layers, packages, root files and mentions', () => {
    const code = [
      "import { A } from './b/x.js';",
      "import { B } from '../x/x.js';",
      "import { C } from 'rxjs';",
      "import { D } from '../app.setup.js';",
      "// import { E } from '../c/x.js';",
      'const text = "import { F } from \'../c/x.js\'";',
    ].join('\n');
    expect(graph({ 'a/one.ts': code })).toEqual([]);
  });
});

describe('the cycles of a graph', () => {
  it.each([
    ['no cycle', ['a → b', 'a → c', 'b → c'], []],
    ['a two-module cycle', ['a → b', 'b → a', 'b → c'], [['a', 'b']]],
    ['a three-module cycle', ['a → b', 'b → c', 'c → a'], [['a', 'b', 'c']]],
    [
      'two separate cycles',
      ['a → b', 'b → a', 'b → c', 'c → d', 'd → c'],
      [
        ['a', 'b'],
        ['c', 'd'],
      ],
    ],
  ])('finds %s', (_what, edges, cycles) => {
    expect(cyclesIn(edges)).toEqual(cycles);
  });

  it('accepts a graph whose cyclic edges are all known, and any edge outside a cycle', () => {
    const known = ['a → b', 'b → a'];
    expect(cycleProblems(['a → b', 'b → a', 'b → c'], known)).toEqual([]);
  });

  it('reports a new cycle, its members and how to fix it', () => {
    const problems = cycleProblems(['a → b', 'b → c', 'c → a'], []);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain("AR-54: 'a → b' is in the cycle a, b, c and is not known debt.");
    expect(problems[0]).toContain('implement a port');
    expect(problems[0]).toContain('never add to IMPORTS_IN_A_CYCLE');
  });

  it('reports a new edge between members of a known cycle', () => {
    const known = ['a → b', 'b → c', 'c → a'];
    expect(cycleProblems([...known, 'b → a'], known)).toEqual([
      expect.stringContaining("'b → a' is in the cycle a, b, c and is not known debt."),
    ]);
  });

  it('reports a module that joins a known cycle', () => {
    const known = ['a → b', 'b → a'];
    expect(cycleProblems([...known, 'b → c', 'c → a'], known)).toEqual([
      expect.stringContaining("'b → c' is in the cycle a, b, c and is not known debt."),
      expect.stringContaining("'c → a' is in the cycle a, b, c and is not known debt."),
    ]);
  });

  it('reports every known edge of a broken cycle, the ones still imported included', () => {
    expect(cycleProblems(['a → b'], ['a → b', 'b → a'])).toEqual([
      "AR-54: 'a → b' is no longer part of a cycle: delete it from IMPORTS_IN_A_CYCLE.",
      "AR-54: 'b → a' is no longer part of a cycle: delete it from IMPORTS_IN_A_CYCLE.",
    ]);
  });
});
