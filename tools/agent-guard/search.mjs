// DV-19: which recursive searches print lines of env files. git ignores those files and their names start with a
// dot, so `git grep` and a plain `rg` skip them; `grep -r` reads every file it finds.

/** The packages: folders of the root that hold env files, as the root itself does. */
const ENV_PACKAGES = ['backend', 'frontend'];
/** Where env files live, from the root of the repository. */
const ENV_FOLDERS = ['', '.', ...ENV_PACKAGES];
/** The names a glob is tried against: each file a `.gitignore` of this repository keeps out. */
const ENV_NAMES = [
  '.env',
  ...['local', 'development', 'production', 'test'].map((name) => `.env.${name}`),
  ...['development', 'production', 'test'].map((name) => `.env.${name}.local`),
];

export const isEnvFolder = (path) => ENV_FOLDERS.includes(path?.replace(/\/+$/, ''));

/** A file name glob as a regular expression: `*`, `?`, `[…]`, and `{a,b}`, which rg or the shell reads. */
const toPattern = (glob) =>
  glob.replace(/\[[!^]?\]?[^\]]*\]|\{[^{}]*\}|[\s\S]/g, (part) => {
    if (part === '*') return '.*';
    if (part === '?') return '.';
    if (part.length === 1) return part.replace(/[\\^$.|+()[\]{}]/, '\\$&');
    if (part.startsWith('[')) return part.replace(/\\/g, '\\\\').replace(/^\[!/, '[^');
    return `(?:${part.slice(1, -1).split(',').map(toPattern).join('|')})`;
  });

function globMatches(glob, name) {
  try {
    return new RegExp(`^(?:${toPattern(glob)})$`).test(name);
  } catch {
    return false; // Not a glob, such as a range out of order.
  }
}

/**
 * The folders a path operand may stand for: itself and, when its last segment is a glob or a list in
 * braces, each package that segment matches: `*` at the root is `backend docs frontend …`.
 */
export function foldersOf(operand) {
  const path = operand.replace(/\/+$/, '');
  const at = path.lastIndexOf('/') + 1;
  const segment = path.slice(at);
  if (!/[*?[{]/.test(segment)) return [operand];
  const matched = ENV_PACKAGES.filter((name) => globMatches(segment, name));
  return [operand, ...matched.map((name) => path.slice(0, at) + name)];
}

/**
 * Whether one of the env files passes `filters`, a list of `{ glob, keeps }` in the order given. The
 * last one that matches a name decides, and `byDefault` decides for a name that none matches.
 */
const letsEnvFileIn = (filters, byDefault) =>
  ENV_NAMES.some(
    (name) => filters.findLast(({ glob }) => globMatches(glob, name))?.keeps ?? byDefault,
  );

/** A file that no `--include` or `--exclude` matches is read, unless the first one is `--include`. */
function grepReadsEnvFiles(options) {
  const isRecursive = options.some(
    ({ name, value }) =>
      ['-r', '-R', '--recursive', '--dereference-recursive'].includes(name) ||
      (['-d', '--directories'].includes(name) && value === 'recurse'),
  );
  if (!isRecursive) return false;
  const filters = options
    .filter(({ name }) => name === '--include' || name === '--exclude')
    .map(({ name, value = '' }) => ({ glob: value, keeps: name === '--include' }));
  return letsEnvFileIn(filters, !filters[0]?.keeps);
}

/** rg reads an env file only when told to read both the hidden files and the ignored ones. */
function rgReadsEnvFiles(options) {
  const count = (...names) => options.filter(({ name }) => names.includes(name)).length;
  const unrestricted = count('-u', '--unrestricted');
  const readsIgnored = unrestricted > 0 || count('--no-ignore', '--no-ignore-vcs') > 0;
  const readsHidden = unrestricted > 1 || count('--hidden', '-.') > 0;
  if (!readsIgnored || !readsHidden) return false;

  const globs = options
    .filter(({ name }) => ['-g', '--glob', '--iglob'].includes(name))
    .map(({ value = '' }) => value);
  const filters = globs.flatMap((glob) => {
    if (!glob.startsWith('!'))
      return [{ glob: glob.slice(glob.lastIndexOf('/') + 1), keeps: true }];
    const left = glob.slice(1).replace(/^\*\*\//, '');
    // One with a folder leaves out only the files of that folder.
    return left.includes('/') ? [] : [{ glob: left, keeps: false }];
  });
  // With a type, rg reads only the files of that type, and no built-in one covers env files. A glob
  // that keeps files does the same, and wins over the type.
  const keepsType = count('-t', '--type') > 0 && !count('--type-add');
  return letsEnvFileIn(filters, !keepsType && !filters.some(({ keeps }) => keeps));
}

const GREP_NAMES_OR_COUNTS =
  '-l --files-with-matches -L --files-without-match -c --count -q --quiet --silent'.split(' ');
/** The last one decides, and `--json` prints the lines; in rg, `-L` follows links. */
const RG_OUTPUTS =
  '-l --files-with-matches --files-without-match -c --count --count-matches --files --json'.split(
    ' ',
  );

/** Whether the search prints nothing: its exit code is the answer. */
export const isQuiet = (options) =>
  options.some(({ name }) => ['-q', '--quiet', '--silent'].includes(name));

/** Whether the search prints names, counts or nothing instead of the lines it finds. */
export function printsNoLine(program, options) {
  const has = (names) => options.some(({ name }) => names.includes(name));
  if (program !== 'rg') return has(GREP_NAMES_OR_COUNTS);
  const output = options.findLast(({ name }) => RG_OUTPUTS.includes(name))?.name ?? '--json';
  return isQuiet(options) || output !== '--json';
}

/** `rg --files` searches nothing: it lists the names of the files it would read. */
export const listsFiles = (program, options) =>
  program === 'rg' &&
  options.some(({ name }) => name === '--files') &&
  printsNoLine(program, options);

/** Whether a search with these options, in a folder that holds env files, would read them. */
export const readsEnvFiles = (program, options) =>
  program === 'rg' ? rgReadsEnvFiles(options) : grepReadsEnvFiles(options);
