// DV-19: which recursive searches read env files. git ignores those files and their names start with a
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
  if (count('--files')) return false; // It prints names, not lines.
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
  // With a glob that keeps files, rg reads only the ones it matches.
  return letsEnvFileIn(filters, !filters.some(({ keeps }) => keeps));
}

/** Whether a search with these options, in a folder that holds env files, would read one. */
export const readsEnvFiles = (program, options) =>
  program === 'rg' ? rgReadsEnvFiles(options) : grepReadsEnvFiles(options);
