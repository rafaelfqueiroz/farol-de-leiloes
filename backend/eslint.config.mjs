// Flat ESLint config for the backend (DEVELOPMENT §1/§2, TESTING §9).
// Legacy violations are listed in eslint-suppressions.json (ESLint bulk suppressions), never
// disabled here; #30 removes them. New code is held to every rule below from the day it lands.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import globals from 'globals';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { moduleLayerDirection } from './eslint-rules/module-layer-direction.mjs';
import { moduleLayers } from './eslint-rules/module-layers.mjs';
import { modulePublicSurface } from './eslint-rules/module-public-surface.mjs';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

// Every top-level directory of src/ is a module (ARCHITECTURE §3).
const modules = readdirSync(new URL('./src/', import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

// AR-05: `domain/` is pure — no framework, no I/O, no ambient clock or environment.
const domainForbiddenModules = [
  'mongoose',
  'rxjs',
  'stripe',
  'nodemailer',
  'puppeteer',
  'parse5',
  'passport',
  'bcrypt',
  'cache-manager',
  'class-validator',
  'class-transformer',
  'axios',
  'node-fetch',
  'undici',
  'fs',
  'http',
  'https',
  'net',
  'child_process',
].flatMap((name) => [name, `node:${name}`]);

const domainImportRule = {
  paths: domainForbiddenModules.map((name) => ({
    name,
    message: 'AR-05: domain/ imports no framework, database client, vendor SDK or I/O.',
  })),
  patterns: [
    {
      group: ['@nestjs/*', '@aws-sdk/*', 'passport-*', 'puppeteer-*', 'fs/*', 'node:fs/*'],
      message: 'AR-05: domain/ imports no framework, database client, vendor SDK or I/O.',
    },
  ],
};

// AR-09: another module is reached through its exported service, never its repository or schema.
// The specifiers are ESM, so each file is matched with and without its `.js` extension.
// Known limit: the patterns match the text of a specifier, not the file it points at. In favorites/,
// `./auctions/x.repository.js` would be reported although the file is its own, so a module's
// subfolder must not be named like another module (none is today). The local rules resolve each path
// and do not have this limit.
const crossModuleFiles = ['repository', 'schema', 'schemas'].flatMap((kind) => [
  `*.${kind}`,
  `*.${kind}.js`,
]);

// AR-12: the access/ repositories other modules are meant to use, each listed by name (the rest of
// access/ stays closed): the two owner-scoped bases a module builds its own repository on, and the
// plan-limit counters (AR-15), which OwnerCountersModule exports to whoever counts against a limit.
// The local rule reads the same list for import() and import('…') types, and in production code it
// reports a static import that only looks like one: `../auctions/access/owner-scoped.repository`.
const sharedRepositories = [
  'access/account-scoped.repository',
  'access/owner-scoped.repository',
  'access/owner-counter.repository',
];

const crossModulePatterns = (self) => ({
  group: [
    ...modules
      .filter((other) => other !== self)
      .flatMap((other) => [
        // `/**/` matches no folder too: schemas/ directly under the module, or at any depth in it.
        `**/${other}/**/schemas`,
        `**/${other}/**/schemas/**`,
        ...crossModuleFiles.map((file) => `**/${other}/**/${file}`),
      ]),
    ...sharedRepositories.flatMap((file) => [`!**/${file}`, `!**/${file}.js`]),
  ],
  message:
    "AR-09: never import another module's repository, schema or model. Ask its exported service.",
});

// AR-53: shared code, open to every module. access/ is here for its base repositories, guards and
// context providers; AR-09 above still closes the rest of its repositories.
const sharedModules = ['common', 'config', 'access'];

const domainOnlyProperties = [
  { object: 'process', property: 'env', message: 'AR-05: domain/ reads no environment.' },
  {
    object: 'Date',
    property: 'now',
    message: 'AR-05/AR-24: domain/ takes the current time as an argument.',
  },
];

const domainOnlySyntax = [
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message: 'AR-05/AR-24: domain/ takes the current time as an argument; no new Date().',
  },
];

// AR-24: "now" is injected. Outside common/clock/ (SystemClock), the current time comes from the
// Clock provider; `new Date(value)` parsing or copying a value is fine. Specs build fixed instants.
const ambientClockSyntax = [
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message: 'AR-24: ask the injected Clock for the current time (clock.now()), not new Date().',
  },
  {
    selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
    message: 'AR-24: ask the injected Clock for the current time (clock.now()), not Date.now().',
  },
];

// AR-23, BR-003-23/24: one rule for time. A wall clock is built and read in Brasília only through
// common/clock/brasilia-time.ts, so `new Date(y, m, d…)` (the server's own zone), `toLocale*String`
// and `Intl.DateTimeFormat` (the server's locale and zone) are banned everywhere else in src/.
// Specs build fixed instants and are exempt.
const brasiliaTimeSyntax = [
  {
    selector: "NewExpression[callee.name='Date'][arguments.length>=2]",
    message:
      'AR-23: new Date(y, m, d…) reads the fields in the server zone. Use brasiliaWallClockToInstant (common/clock/brasilia-time.ts).',
  },
  {
    selector: 'MemberExpression[property.name=/^toLocale(Date|Time)?String$/]',
    message:
      'AR-23: toLocale*String uses the server locale and zone. Use the formatters of common/clock/brasilia-time.ts.',
  },
  {
    selector: "MemberExpression[object.name='Intl'][property.name='DateTimeFormat']",
    message:
      'AR-23: Intl.DateTimeFormat uses the server zone. Use the formatters of common/clock/brasilia-time.ts.',
  },
];

export default defineConfig(
  {
    ignores: ['dist/**', 'dist-e2e/**', 'node_modules/**', 'coverage/**', 'data/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        // Type-aware linting: no-floating-promises needs type information.
        projectService: true,
        tsconfigRootDir: rootDir,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error', // DV-02
      '@typescript-eslint/no-non-null-assertion': 'error', // DV-03
      '@typescript-eslint/no-floating-promises': 'error', // an un-awaited write is silent data loss
      // `import x = require('pkg')` is the typed import of an `export =` package without
      // esModuleInterop; a bare require() stays banned.
      '@typescript-eslint/no-require-imports': ['error', { allowAsImport: true }],
      'no-console': 'error', // DV-11, AR-45: NestJS Logger only
    },
  },
  // AR-09, one block per module so each module is allowed its own files.
  ...modules.map((self) => ({
    files: [`src/${self}/**/*.ts`],
    rules: {
      'no-restricted-imports': ['error', { patterns: [crossModulePatterns(self)] }],
    },
  })),
  // AR-53 and AR-54. The files directly in src/ are the composition root and may import any module;
  // specs are out of scope for now.
  {
    files: ['src/*/**/*.ts'],
    ignores: ['src/**/*.spec.ts'],
    plugins: {
      farol: {
        rules: {
          'module-public-surface': modulePublicSurface,
          'module-layers': moduleLayerDirection,
        },
      },
    },
    rules: {
      'farol/module-public-surface': [
        'error',
        { modules, shared: sharedModules, sharedRepositories },
      ],
      'farol/module-layers': ['error', { layers: moduleLayers }],
    },
  },
  // AR-42: process.env is read only by the config module; everything else injects typed config.
  // (The domain blocks below replace this rule's options and keep process.env in their list.)
  {
    files: ['src/**/*.ts'],
    ignores: ['src/config/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'env',
          message: 'AR-42: read configuration through ConfigService<Env, true>, not process.env.',
        },
      ],
    },
  },
  // AR-24 + AR-23 (the domain blocks below replace this rule's options with their stricter list).
  {
    files: ['src/**/*.ts'],
    ignores: ['src/common/clock/**', 'src/**/*.spec.ts'],
    rules: { 'no-restricted-syntax': ['error', ...ambientClockSyntax, ...brasiliaTimeSyntax] },
  },
  // common/clock/ may read the ambient clock (SystemClock) but only brasilia-time.ts owns the zone.
  {
    files: ['src/common/clock/**/*.ts'],
    ignores: ['src/common/clock/brasilia-time.ts', 'src/**/*.spec.ts'],
    rules: { 'no-restricted-syntax': ['error', ...brasiliaTimeSyntax] },
  },
  // AR-05 (later blocks win, so the domain blocks repeat the AR-09 patterns of their module).
  ...modules.map((self) => ({
    files: [`src/${self}/**/domain/**/*.ts`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: domainImportRule.paths,
          patterns: [...domainImportRule.patterns, crossModulePatterns(self)],
        },
      ],
      'no-restricted-properties': ['error', ...domainOnlyProperties],
      'no-restricted-syntax': ['error', ...domainOnlySyntax, ...brasiliaTimeSyntax],
    },
  })),
  // Specs in domain/ keep AR-05/AR-24 but build fixed instants any way they need.
  ...modules.map((self) => ({
    files: [`src/${self}/**/domain/**/*.spec.ts`],
    rules: { 'no-restricted-syntax': ['error', ...domainOnlySyntax] },
  })),
  {
    // Plain JS/MJS (this config) has no tsconfig project to type-check against.
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
);
