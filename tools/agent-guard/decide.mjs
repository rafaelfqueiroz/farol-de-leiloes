// DV-19: the one decision both coding-agent harnesses ask for before they run a command. It refuses
// what the rules forbid to agents, and nothing else: each simple command is judged by its program and
// its arguments, never by searching the text, so a commit message may name a forbidden command.
// It is a safety net, not a security boundary. When in doubt it allows; the rules still bind.
// To add a refusal, first add its commands to backend/test/structural/agent-guard.spec.ts.
import { posix } from 'node:path';
import { changesMain } from './github-api.mjs';
import {
  expandBraces,
  isEnvFolder,
  isQuiet,
  listsFiles,
  matchesEnvFile,
  pathsOf,
  printsNoLine,
  readsEnvFiles,
} from './search.mjs';
import { parseArguments, parseShell, REPOSITORY_ROOT, UNKNOWN } from './shell.mjs';

const refuse = (rule, reason) => ({ allow: false, rule, reason });

const APPS = refuse(
  'DV-18',
  'agents never start the apps on the host; the developer runs them. ' +
    'For an end-to-end run use `npm run test:e2e` in frontend/.',
);
const HOOKS = refuse(
  'TS-30',
  'agents never bypass the git hooks. Fix what the hook reports, then run the command without the bypass.',
);
const ADMIN_MERGE = refuse(
  'DV-27',
  'agents never use the admin bypass; the owner merges. Wait for the required checks and ask the owner.',
);
const API_CHANGE = refuse(
  'DV-27',
  'agents never merge, move main or change its protection through the API: the owner merges, and ' +
    'only the owner edits the ruleset. Open a pull request, wait for the required checks and ask the owner.',
);
const PUSH_TO_MAIN = refuse(
  'DV-27',
  'nothing is pushed to main. Push your own branch by name and open a pull request.',
);
const FORCE_PUSH = refuse(
  'DV-19',
  'agents never force-push, to any branch. Add a new commit instead of rewriting a pushed one; ' +
    'if the history has to change, ask the owner.',
);
const LOCAL_DATABASE = refuse(
  'DV-19',
  "agents never touch the developer's local database, nor the one an env file names. " +
    'Databases come from Testcontainers (DV-17): use `npm run test:integration` or ' +
    '`npm run test:isolation`; migrations run there through `npm run test:integration`.',
);
const ENV_FILE = refuse(
  'DV-19',
  'agents never read, print or edit env files. Read `.env.example` for the names, or ask the owner.',
);
const ENV_SEARCH = refuse(
  'DV-19',
  'this search covers a folder that holds env files, leaves at least one of them in, and would print ' +
    'its matching lines. Use `git grep` or a plain `rg`, which skip ignored files, search a subfolder ' +
    'such as `backend/src`, or filter the files: with grep, an `--include` such as ' +
    "`--include='*.ts'` before any `--exclude`; with rg, `-t ts`.",
);
const ENV_NAMES = refuse(
  'DV-19',
  'this search covers a folder that holds env files, and another command is given the names it ' +
    'finds, so it would open those files. Use `git grep -l … | xargs …`, which skips ignored files, ' +
    'or search a subfolder such as `backend/src`.',
);

const KEYWORDS = '{ } ! if then elif else fi while until do done coproc'.split(' ');
const ASSIGNMENT = /^([A-Za-z_]\w*)\+?=([\s\S]*)$/;
const MAX_DEPTH = 20;
/** How many times the body of a `for` loop is judged, nested loops multiplied. */
const MAX_TURNS = 100;

const START_SCRIPTS = ['start', 'start:dev', 'start:debug', 'start:prod', 'dev'];
/** The compiled or source entry point of the API: what its start scripts run. */
const API_ENTRY_POINT = /(?:^|\/)(?:dist|src)\/main(?:\.[jt]s)?$/;
/** Backend scripts that load the env file and write to the database it names. */
const DATABASE_SCRIPTS = [
  'migrate',
  'grant-admin',
  'plans:upsert',
  'legal:record-validation',
  'offices:pass-ownership',
];
/** What those scripts run. */
const DATABASE_ENTRY_POINT =
  /(?:^|\/)(?:dist|src)\/(?:migrations|access\/grant-admin|plans\/upsert|privacy\/legal-validation\/record|offices\/pass-ownership)\/run(?:\.[jt]s)?$/;
const MONGO_CLIENTS = 'mongosh mongo mongodump mongorestore mongoexport mongoimport'.split(' ');
const LOCAL_MONGO_HOST = String.raw`mongodb(?:\+srv)?:\/\/(?:[^\/\s]*[@,])?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal)(?![\w.-])`;
/** The whole argument, or the value in `NAME=` and `--name=`; not a sentence that mentions one. */
const LOCAL_MONGO_ARGUMENT = new RegExp(`^(?:[\\w.-]+=)?${LOCAL_MONGO_HOST}`, 'i');
const LOCAL_MONGO_ANYWHERE = new RegExp(LOCAL_MONGO_HOST, 'i');
const MONGO_DRIVER = /mongoose|MongoClient|pymongo/;
/** Programs whose arguments are text to write or to look for, never a database to connect to. */
const TEXT_PROGRAMS = 'echo printf grep egrep fgrep rg sed awk gawk git gh'.split(' ');

const wrapper = (...valued) => ({ valued, skip: 0 });
/** Programs that run the command in their arguments, with the options of theirs that take a value. */
const WRAPPERS = {
  env: wrapper('-u', '--unset', '-C', '--chdir', '-S', '--split-string'),
  'cross-env': wrapper(),
  command: wrapper(),
  builtin: wrapper(),
  exec: wrapper('-a'),
  nohup: wrapper(),
  setsid: wrapper(),
  time: wrapper('-f', '-o'),
  nice: wrapper('-n', '--adjustment'),
  stdbuf: wrapper('-i', '-o', '-e'),
  caffeinate: wrapper('-t', '-w'),
  sudo: wrapper('-u', '-g', '-h', '-p', '-C', '--user', '--group'),
  xargs: wrapper(
    '-I',
    '-n',
    '-P',
    '-L',
    '-d',
    '-s',
    '-E',
    '-a',
    '--arg-file',
    '--max-args',
    '--max-procs',
    '--delimiter',
  ),
  timeout: { ...wrapper('-s', '--signal', '-k', '--kill-after'), skip: 1 },
  gtimeout: { ...wrapper('-s', '--signal', '-k', '--kill-after'), skip: 1 },
};
const SHELLS = 'sh bash zsh dash ksh'.split(' ');
const integration = (valued, ...attached) => ({ valued: valued.split(' '), attached });
/**
 * The options of each git subcommand that take a value, then the ones that take it only when it is
 * attached, as `git <subcommand> -h` lists them: the same letter means other things in another one.
 */
const INTEGRATIONS = {
  merge: integration(
    '-s -X -m -F --strategy --strategy-option --message --file --cleanup --into-name',
    '-S',
  ),
  pull: integration(
    '-s -X -o --strategy --strategy-option --cleanup --upload-pack --depth --shallow-since ' +
      '--shallow-exclude --deepen --refmap --server-option --negotiation-tip',
    '-S',
    '-r',
    '-j',
  ),
  rebase: integration(
    '-C -x -s -X --onto --whitespace --empty --exec --strategy --strategy-option',
    '-S',
    '-r',
  ),
  am: integration(
    '-C -p --quoted-cr --whitespace --directory --exclude --include --patch-format ' +
      '--resolvemsg --empty',
    '-S',
  ),
};
const PACKAGE_RUNNERS = ['npx', 'pnpx', 'bunx'];
const NODE_RUNNERS = 'node tsx ts-node ts-node-dev nodemon'.split(' ');
const PYTHONS = ['python', 'python3'];
const CONTAINER_TOOLS = ['docker', 'podman', 'nerdctl'];

// Every option that takes its value from the next argument, in GNU and in BSD (macOS) grep, and in
// ripgrep 14 (`rg --help`). One left out would make its value the pattern, and the pattern the path.
const GREP_VALUES =
  '-e -f -m -A -B -C -d -D --regexp --file --max-count --after-context --before-context --context ' +
  '--include --include-dir --exclude --exclude-dir --exclude-from --directories --devices ' +
  '--binary-files --label --group-separator';
/** Of rg only: with it there is no pattern, and every operand is a path. */
const RG_FILES = '--files';
const RG_VALUES =
  '-e -f -m -A -B -C -d -g -t -T -j -M -r -E --regexp --file --max-count --after-context ' +
  '--before-context --context --glob --iglob --type --type-not --type-add --type-clear --replace ' +
  '--encoding --engine --threads --max-depth --maxdepth --max-columns --max-filesize --sort --sortr ' +
  '--color --colors --ignore-file --pre --pre-glob --context-separator --field-context-separator ' +
  '--field-match-separator --path-separator --hyperlink-format --hostname-bin --dfa-size-limit ' +
  '--regex-size-limit --generate';
const search = (values, ...noPattern) => ({
  valued: values.split(' '),
  script: ['-e', '-f', '--regexp', '--file', ...noPattern],
});
/**
 * Programs whose first operand is a pattern or a program instead of a file, unless one of the
 * `script` options already gave it.
 */
const PATTERN_PROGRAMS = {
  grep: search(GREP_VALUES),
  egrep: search(GREP_VALUES),
  fgrep: search(GREP_VALUES),
  rg: search(RG_VALUES, RG_FILES),
  sed: {
    valued: ['-e', '-f', '--expression', '--file'],
    script: ['-e', '-f', '--expression', '--file'],
  },
  awk: { valued: ['-F', '-v', '-f'], script: ['-f'] },
  gawk: { valued: ['-F', '-v', '-f'], script: ['-f'] },
  jq: { valued: ['-f', '--from-file', '-L', '--indent'], script: ['-f', '--from-file'] },
  yq: {
    valued: '-o --output-format -p --input-format -I --indent --from-file'.split(' '),
    script: ['--from-file'],
  },
};
const YQ_SUBCOMMANDS = ['eval', 'e', 'eval-all', 'ea'];
/** Programs whose operands are all paths, even one with a space that reads like a sentence. */
const FILE_PROGRAMS =
  'cat less more head tail bat cp mv source . xxd strings base64 diff open code vi vim nano'.split(
    ' ',
  );
/** Programs, and the shell's own `[[` and `case`, that name a file or ask about it, never open it. */
const NAMING_PROGRAMS = 'ls test [ [[ case echo printf stat'.split(' ');
/** Git subcommands that only name a file. */
const NAMING_GIT = ['check-ignore', 'ls-files', 'status'];
/** Options of git and gh whose value is text to write or to look for, not a file. */
const GIT_COMMIT_TEXTS = '-m --message --author --date --trailer'.split(' ');
const GIT_TEXTS = '-m --message --author --committer --grep -S -G'.split(' ');
const GH_TEXTS = '-b --body -t --title --subject -q --jq -S --search'.split(' ');
const FILE_OPTIONS = ['--include', '-g', '--glob', '--iglob', '-f', '--file', '--from-file'];
/** An option that names what to leave out; its value may also be the next argument. */
const EXCLUSION = /^--(?:exclude|ignore)(?:-dir|-pattern)?(?:$|=)/;

/** `.env` and `.env.<something>`, or a glob that starts like them; `.env.example` holds no secret. */
function isEnvFile(path) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return /^\.env(?:$|[.*?[{])/.test(name) && name !== '.env.example';
}

/** The paths one argument may hold: `x`, `--file=x`, `f=@x;type=y`, `HEAD:x`, `x:/in/a/container`. */
function pathsIn(argument) {
  // A git pathspec that leaves files out.
  if (/^:(?:[!^]|\([^)]*exclude)/.test(argument)) return [];
  // A sentence may end in a path; an absolute or explicitly relative path may hold a space.
  if (/\s/.test(argument) && !/^(?:~|\.{0,2})\//.test(argument)) return [];
  // `-T.env`: a value attached to a short option.
  const text = argument.replace(/https?:\/\/.*/, '').replace(/^-\w(?=\.)/, '');
  return text.split(/[=@:;,)]/);
}

/** The refusal of arguments that name an env file, whatever the program does with it. */
function envFiles(args) {
  const isNamed = args.some(
    (arg, index) =>
      !EXCLUSION.test(arg) &&
      !(EXCLUSION.test(args[index - 1] ?? '') && !args[index - 1].includes('=')) &&
      pathsIn(arg).some(isEnvFile),
  );
  return isNamed ? ENV_FILE : null;
}

/** The arguments before `rest`, the ones a program that runs another command keeps for itself. */
const before = (args, rest) => args.slice(0, args.length - rest.length);

/** The operands and the option values that are not in `texts`. */
function withoutTexts(args, texts) {
  const { options, operands } = parseArguments(args, { valued: [...texts, '-F'] });
  const values = options.filter(({ name }) => !texts.includes(name)).map(({ value }) => value);
  return [...operands, ...values.filter((value) => value !== undefined)];
}

/** The refusal of a package script, by its name. */
function packageScript(name) {
  if (START_SCRIPTS.includes(name)) return APPS;
  return DATABASE_SCRIPTS.includes(name) ? LOCAL_DATABASE : null;
}

const RECURSIVE_SEARCHES = ['grep', 'egrep', 'fgrep', 'rg'];

/** Begins a path that is relative to where the command starts, not to the current folder. */
const START = '${.start}';
const isAbsolute = (path) => /^[/~]/.test(path);
/** The path of a known folder, for use from any other one. */
const anchored = (folder) => (isAbsolute(folder) ? folder : `${START}/${folder}`);

/**
 * The folder `to`, seen from `from`, or undefined when only the shell knows it: one of them comes
 * from a variable or a substitution the guard cannot resolve. The caller knows where `~` is.
 */
function enter(from, to) {
  if (to.startsWith(`${START}/`)) return enter('.', to.slice(START.length + 1));
  if (to.includes('$')) return undefined;
  if (isAbsolute(to)) return to;
  return from === undefined ? undefined : posix.join(from, to);
}

/** The first words of a simple command, without the shell's keywords. */
function withoutKeywords(words) {
  const at = words.findIndex((word) => !KEYWORDS.includes(word));
  return at < 0 ? [] : words.slice(at);
}

/**
 * The `for NAME in …` loop at `index`: its name, its words, and where the `done` that ends it is.
 * Undefined for any other command.
 */
function forLoop(commands, index) {
  const [keyword, name, separator, ...values] = withoutKeywords(commands[index].words ?? []);
  if (keyword !== 'for' || separator !== 'in') return undefined;
  let end = index + 1;
  for (let depth = 0; end < commands.length; end += 1) {
    const [first] = commands[end].words ?? [];
    if (first === 'do') depth += 1;
    if (first === 'done') depth -= 1;
    if (first === 'done' && depth <= 0) break;
  }
  return { name, values: values.flatMap(expandBraces), end };
}
const programName = (word) => word.slice(word.lastIndexOf('/') + 1);
const has = (options, ...names) => options.some(({ name }) => names.includes(name));
const valueOf = (options, ...names) => options.find(({ name }) => names.includes(name))?.value;

/** The program a simple command runs in the end, after its variables and wrappers such as `time`. */
function programOf(words) {
  const rest = withoutKeywords(words);
  const start = rest.findIndex((word) => !ASSIGNMENT.test(word));
  if (start < 0) return '';
  const [word, ...args] = rest.slice(start);
  const name = programName(word);
  if (name === 'xargs' || !Object.hasOwn(WRAPPERS, name)) return name;
  const { valued, skip } = WRAPPERS[name];
  return programOf(parseArguments(args, { valued, stopAtOperand: true }).operands.slice(skip));
}

/** Whether a command opens, or gives another one, the files whose names it reads. */
function opensNames({ group, words }) {
  if (group) return group.some(opensNames);
  const keywords = words.slice(0, words.length - withoutKeywords(words).length);
  const isLoop = keywords.includes('while') || keywords.includes('until');
  return isLoop || ['xargs', 'parallel'].includes(programOf(words));
}

/**
 * Whether the names the command at `index` prints reach a command that opens them. `byDefault` is
 * the answer for what the last command of its pipeline prints.
 */
function givesNames(commands, index, byDefault) {
  // The substitutions of a command come before it.
  const stages = commands.slice(index).filter(({ givesArguments }) => givesArguments === undefined);
  for (let at = 1; stages[at - 1]?.isPiped && at < stages.length; at += 1) {
    if (opensNames(stages[at])) return true;
    // It prints a number.
    if (programOf(stages[at].words ?? []) === 'wc') return false;
  }
  return byDefault;
}

/**
 * Judges commands in order, and follows what they change: the folder, the branch, the variables.
 * After a `cd` to a folder only the shell knows, the folder is undefined, and the rules that depend
 * on it allow until a `cd` to a folder the guard can tell.
 */
class Guard {
  constructor(branchOf, fromRoot, rootOf) {
    this.branchOf = branchOf;
    this.fromRoot = fromRoot;
    this.rootOf = rootOf;
  }

  shell(text, scope) {
    return scope.depth > MAX_DEPTH ? null : this.list(parseShell(text), scope);
  }

  list(commands, scope) {
    const { namesAreOpened } = scope;
    for (let index = 0; index < commands.length; index += 1) {
      const command = commands[index];
      const { group, givesArguments } = command;
      scope.namesAreOpened = givesArguments ?? givesNames(commands, index, namesAreOpened);
      const refusal = group ? this.list(group, { ...scope }) : this.command(command, scope);
      if (refusal) return refusal;
      const loop = forLoop(commands, index);
      if (loop) {
        const body = commands.slice(index + 1, loop.end);
        // `done | xargs …`
        scope.namesAreOpened = givesNames(commands, loop.end, namesAreOpened);
        const inLoop = this.loop(loop, body, scope);
        if (inLoop) return inLoop;
        index = loop.end - 1;
      }
    }
    return null;
  }

  /** Judges the body once per word, as the shell runs it; once for a list that is empty or too long. */
  loop({ name, values }, body, scope) {
    const { turns } = scope;
    const isShort = values.length > 0 && turns * values.length <= MAX_TURNS;
    scope.turns = isShort ? turns * values.length : turns;
    for (const value of isShort ? values : [UNKNOWN]) {
      scope.assigned = { ...scope.assigned, [name]: this.resolve(value, scope) };
      const refusal = this.list(body, scope);
      if (refusal) return refusal;
    }
    scope.turns = turns;
    return null;
  }

  /**
   * A path with what the guard can tell put in: the values given to variables earlier in the
   * command and, at its start, the current folder and the root of its repository. The rest stays.
   */
  resolve(path, { folder, assigned }) {
    return path.replace(/\$(?:(\w+)|\{([\w.]+)\})/g, (text, plain, braced, at) => {
      const name = plain ?? braced;
      if (name === 'PWD') return at > 0 || folder === undefined ? text : anchored(folder);
      if (text === REPOSITORY_ROOT && at === 0) {
        const root = folder === undefined ? '' : this.rootOf(folder);
        return root ? anchored(root) : UNKNOWN;
      }
      return Object.hasOwn(assigned, name) ? assigned[name] : text;
    });
  }

  /** `scope` is changed by `cd`, `export` and `git switch`, for the commands that follow. */
  command({ words: allWords, reads, writes, stdin }, scope) {
    if ([...reads, ...writes].some(isEnvFile)) return ENV_FILE;
    const words = withoutKeywords(allWords);
    let start = 0;
    const assigned = {};
    for (; start < words.length; start += 1) {
      const [, name, value] = ASSIGNMENT.exec(words[start]) ?? [];
      if (!name) break;
      if (LOCAL_MONGO_ARGUMENT.test(value)) return LOCAL_DATABASE;
      assigned[name] = this.resolve(value, scope);
    }
    if (start === words.length) {
      // No program: the assignments are the shell's own, and stay.
      scope.assigned = { ...scope.assigned, ...assigned };
      const exported = Object.entries(assigned).filter(([name]) =>
        Object.hasOwn(scope.variables, name),
      );
      scope.variables = { ...scope.variables, ...Object.fromEntries(exported) };
      return null;
    }
    const [word, ...args] = words.slice(start);
    const variables = { ...scope.variables, ...assigned };
    return this.program(programName(word), args, stdin, scope, variables);
  }

  program(name, args, stdin, scope, variables) {
    // What another program is given to run: it sees the variables, and cannot change the scope.
    const inner = { ...scope, variables, depth: scope.depth + 1 };
    const run = (words) =>
      inner.depth > MAX_DEPTH ? null : this.command({ words, reads: [], writes: [], stdin }, inner);

    if (MONGO_CLIENTS.includes(name)) return LOCAL_DATABASE;
    if (!TEXT_PROGRAMS.includes(name) && args.some((arg) => LOCAL_MONGO_ARGUMENT.test(arg))) {
      return LOCAL_DATABASE;
    }
    if (NAMING_PROGRAMS.includes(name)) return null;
    if (FILE_PROGRAMS.includes(name) && args.some(isEnvFile)) return ENV_FILE;
    if (name === 'jq') return this.jq(args);
    if (name === 'yq') return this.yq(args);
    if (Object.hasOwn(PATTERN_PROGRAMS, name)) {
      const { options } = this.patternArguments(args, PATTERN_PROGRAMS[name]);
      if (listsFiles(name, options) && !scope.namesAreOpened) return null;
      const refusal = this.files(args, PATTERN_PROGRAMS[name]);
      return refusal ?? (RECURSIVE_SEARCHES.includes(name) ? this.search(name, args, scope) : null);
    }
    if (Object.hasOwn(WRAPPERS, name)) return this.wrapped(name, args, inner, run);
    if (SHELLS.includes(name)) return this.shellProgram(args, stdin, inner);
    if (PACKAGE_RUNNERS.includes(name)) return this.packageRunner(args, inner, run);
    if (NODE_RUNNERS.includes(name)) return this.node(args, stdin, run) ?? envFiles(args);
    if (CONTAINER_TOOLS.includes(name)) return this.container(args, run);
    if (PYTHONS.includes(name)) {
      const { options, operands } = parseArguments(args, {
        valued: ['-c', '-m'],
        stopAtOperand: true,
      });
      const code = valueOf(options, '-c') ?? (operands.length ? '' : stdin);
      return this.code(code) ?? envFiles(args);
    }

    switch (name) {
      case 'git':
        return this.git(args, scope, variables);
      case 'gh':
        return this.gh(args, stdin);
      case 'npm':
        return this.npm(args, inner, run) ?? envFiles(args);
      case 'yarn':
      case 'pnpm':
      case 'bun':
        return this.otherPackageManager(args, run) ?? envFiles(args);
      case 'next':
        return this.next(args) ?? envFiles(args);
      case 'nest':
        return ['start', 's'].includes(args[0]) && !args.includes('--help') ? APPS : envFiles(args);
      case 'find':
        return this.find(args, run);
      case 'eval':
        return this.shell(args.join(' '), inner);
      case 'cd':
      case 'pushd':
        this.enterFolder(name, args, scope);
        return null;
      case 'export':
        for (const arg of args) {
          const [, key, value] = ASSIGNMENT.exec(arg) ?? [];
          if (key) {
            scope.assigned = { ...scope.assigned, [key]: this.resolve(value, scope) };
          }
          // `export NAME` gives the programs that follow the value NAME has, or gets later.
          const name = key ?? arg;
          scope.variables = { ...scope.variables, [name]: scope.assigned[name] };
        }
        return null;
      default:
        // Any other program may read or write what it is given.
        return envFiles(args);
    }
  }

  /** What `cd` or `pushd` changes. `-` is the folder before the last one. */
  enterFolder(name, args, scope) {
    const [target = name === 'cd' ? '~' : '-'] = parseArguments(args).operands;
    const { folder, previous } = scope;
    scope.folder = target === '-' ? previous : enter(folder, this.resolve(target, scope));
    scope.previous = folder;
    // Another folder the guard does not know may be in another repository.
    if (scope.folder === undefined) scope.branches = { ...scope.branches, [UNKNOWN]: undefined };
  }

  /** The worktree of a folder: every folder of it has the same branch checked out. */
  worktreeOf(folder) {
    return folder === undefined ? UNKNOWN : this.rootOf(folder) || folder;
  }

  /** The options of a pattern program, and its operands without the pattern. */
  patternArguments(args, { valued, script }) {
    const { options, operands } = parseArguments(args, { valued });
    if (has(options, ...script)) return { options, files: operands };
    // `sed -i ''` (macOS) puts an empty suffix before the script.
    return { options, files: operands.slice(operands[0] === '' ? 2 : 1) };
  }

  files(args, program) {
    const { options, files: operands } = this.patternArguments(args, program);
    // `rg -g '!x'` leaves x out.
    const given = options.filter(
      ({ name, value }) => FILE_OPTIONS.includes(name) && !value?.startsWith('!'),
    );
    const files = [...operands, ...given.map(({ value }) => value ?? '')];
    return files.some(isEnvFile) ? ENV_FILE : envFiles(files);
  }

  /** The files and the folders a search is given. Without a path it searches the current folder. */
  search(name, args, scope) {
    const { options, files } = this.patternArguments(args, PATTERN_PROGRAMS[name]);
    const holdsEnvFiles = (path) => {
      const folder = enter(scope.folder, path);
      return folder !== undefined && isEnvFolder(this.fromRoot(folder));
    };
    const paths = files.flatMap((path) => pathsOf(this.resolve(path, scope)));
    const namesOne = paths.some(
      (path) =>
        isEnvFile(path) || (matchesEnvFile(path) && holdsEnvFiles(`${posix.dirname(path)}/`)),
    );
    if (namesOne) return ENV_FILE;

    if (!readsEnvFiles(name, options)) return null;
    const printsNames = printsNoLine(name, options);
    if (printsNames && (!scope.namesAreOpened || isQuiet(options))) return null;
    const folders = paths.length || scope.hasMoreArguments ? paths : ['.'];
    if (!folders.some(holdsEnvFiles)) return null;
    return printsNames ? ENV_NAMES : ENV_SEARCH;
  }

  /** Some options of jq take two arguments: `--arg name value`, `--rawfile name file`. */
  jq(args) {
    const follows = (index, ...names) =>
      [index, index - 1, index - 2].some((at) => names.includes(args[at]));
    const loaded = args.filter((_, index) =>
      ['--slurpfile', '--rawfile'].includes(args[index - 2]),
    );
    const others = args.filter(
      (_, index) => !follows(index, '--arg', '--argjson', '--slurpfile', '--rawfile'),
    );
    return envFiles(loaded) ?? this.files(others, PATTERN_PROGRAMS.jq);
  }

  /** The filter of yq may follow a subcommand: `yq eval '.x' file`. */
  yq(args) {
    const [first] = parseArguments(args, PATTERN_PROGRAMS.yq).operands;
    const at = YQ_SUBCOMMANDS.includes(first) ? args.indexOf(first) : -1;
    return this.files(
      args.filter((_, index) => index !== at),
      PATTERN_PROGRAMS.yq,
    );
  }

  wrapped(name, args, inner, run) {
    const { valued, skip } = WRAPPERS[name];
    const { options, operands } = parseArguments(args, {
      valued,
      stopAtOperand: true,
    });
    // `command -v x` asks where x is.
    if (name === 'command' && has(options, '-v', '-V')) return null;
    const split = name === 'env' ? valueOf(options, '-S', '--split-string') : undefined;
    // xargs adds what it reads, usually paths, after these arguments.
    if (name === 'xargs') inner.hasMoreArguments = true;
    if (split !== undefined) return this.shell([split, ...operands].join(' '), inner);
    return envFiles(before(args, operands)) ?? run(operands.slice(skip));
  }

  shellProgram(args, stdin, inner) {
    let runsText = false;
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index];
      if (!/^[-+]./.test(arg)) {
        const rest = envFiles(args.slice(runsText ? index + 1 : index));
        return (runsText ? this.shell(arg, inner) : null) ?? rest;
      }
      if (arg.startsWith('--')) {
        if (arg === '--rcfile' || arg === '--init-file') index += 1;
      } else {
        runsText ||= arg.includes('c');
        if (/o/i.test(arg)) index += 1;
      }
    }
    return this.shell(stdin, inner);
  }

  packageRunner(args, inner, run) {
    const valued = ['-p', '--package', '-c', '--call', '-w', '--workspace', '--prefix', '--cache'];
    const { options, operands } = parseArguments(args, {
      valued,
      stopAtOperand: true,
    });
    const text = valueOf(options, '-c', '--call');
    if (text !== undefined) return this.shell(text, inner);
    const [name = '', ...rest] = operands;
    const command = [name.replace(/(.)@[^/]*$/, '$1'), ...rest];
    return envFiles(before(args, operands)) ?? run(command);
  }

  npm(args, inner, run) {
    const valued =
      '-C --prefix -w --workspace --loglevel --cache --userconfig --registry --script-shell --package -c --call';
    const { options, operands } = parseArguments(args, {
      valued: valued.split(' '),
    });
    const [subcommand, script] = operands;
    if (['start', 'restart'].includes(subcommand)) return APPS;
    if (['run', 'run-script', 'rum', 'urn'].includes(subcommand)) {
      return packageScript(script);
    }
    if (['exec', 'x'].includes(subcommand)) {
      const text = valueOf(options, '-c', '--call');
      if (text !== undefined) return this.shell(text, inner);
      return script
        ? this.packageRunner(
            args.slice(args.indexOf(script, args.indexOf(subcommand) + 1)),
            inner,
            run,
          )
        : null;
    }
    return null;
  }

  otherPackageManager(args, run) {
    const valued = ['--cwd', '-C', '--dir', '-F', '--filter'];
    let { operands } = parseArguments(args, { valued, stopAtOperand: true });
    if (operands[0] === 'workspace') operands = operands.slice(2);
    if (['run', 'run-script', 'exec', 'dlx', 'x'].includes(operands[0])) {
      ({ operands } = parseArguments(operands.slice(1), {
        valued,
        stopAtOperand: true,
      }));
    }
    return packageScript(operands[0]) ?? run(operands);
  }

  next(args) {
    if (args.some((arg) => ['--help', '-h', '--version', '-v'].includes(arg))) return null;
    // Without a subcommand, next starts the development server.
    const [subcommand = 'dev'] = parseArguments(args, {
      valued: ['-p', '--port', '-H', '--hostname'],
    }).operands;
    return ['dev', 'start'].includes(subcommand) ? APPS : null;
  }

  node(args, stdin, run) {
    const valued =
      '-e --eval -p --print -r --require --import --loader --experimental-loader -C --conditions ' +
      '--env-file --env-file-if-exists --run --watch-path --title';
    const parsed = parseArguments(args, {
      valued: valued.split(' '),
      stopAtOperand: true,
    });
    const { options } = parsed;
    if (has(options, '-c', '--check')) return null;
    const packageRefusal = packageScript(valueOf(options, '--run'));
    if (packageRefusal) return packageRefusal;
    const code = valueOf(options, '-e', '--eval', '-p', '--print');
    if (code !== undefined) return this.code(code);
    const [script = '', ...rest] =
      parsed.operands[0] === 'watch' ? parsed.operands.slice(1) : parsed.operands;
    if (!script || script === '-') return this.code(stdin);
    if (API_ENTRY_POINT.test(script)) return APPS;
    if (DATABASE_ENTRY_POINT.test(script)) return LOCAL_DATABASE;
    // `node node_modules/next/dist/bin/next dev`: the same program, started by its file.
    const name = programName(script).replace(/\.[cm]?js$/, '');
    return ['next', 'nest'].includes(name) ? run([name, ...rest]) : null;
  }

  /** Inline code connects to a database when it names both a driver and a local address. */
  code(text) {
    return LOCAL_MONGO_ANYWHERE.test(text) && MONGO_DRIVER.test(text) ? LOCAL_DATABASE : null;
  }

  /** Inside a container only the database clients matter: its files and its processes are its own. */
  container(args, run) {
    const valued =
      '-H --host --context -l --log-level -f --file -p --project-name --profile --project-directory ' +
      '-e --env --env-file -u --user -w --workdir --index --detach-keys';
    const parse = (rest) =>
      parseArguments(rest, { valued: valued.split(' '), stopAtOperand: true }).operands;
    let operands = parse(args);
    if (['compose', 'container'].includes(operands[0])) operands = parse(operands.slice(1));
    if (operands[0] !== 'exec') return envFiles(args);
    const command = parse(operands.slice(1)).slice(1);
    const refusal = run(command);
    return refusal === LOCAL_DATABASE ? refusal : envFiles(before(args, command));
  }

  find(args, run) {
    const firstTest = args.findIndex((arg) => arg.startsWith('-'));
    const names = args.filter(
      (arg, index) =>
        ['-name', '-iname', '-path'].includes(args[index - 1]) ||
        (index < firstTest && isEnvFile(arg)),
    );
    for (const [index, arg] of args.entries()) {
      if (!['-exec', '-execdir', '-ok', '-okdir'].includes(arg)) continue;
      const rest = args.slice(index + 1);
      const end = rest.findIndex((word) => word === ';' || word === '+');
      const words = rest.slice(0, end < 0 ? rest.length : end);
      const refusal = run(
        words.flatMap((word) => (word === '{}' && names.length ? names : [word])),
      );
      if (refusal) return refusal;
    }
    return null;
  }

  git(args, scope, variables) {
    const valued =
      '-C -c --git-dir --work-tree --namespace --super-prefix --config-env --attr-source';
    const { options, operands } = parseArguments(args, {
      valued: valued.split(' '),
      stopAtOperand: true,
    });
    const [subcommand, ...rest] = operands;
    const settings = options.filter(({ name }) => name === '-c' || name === '--config-env');
    if (settings.some(({ value }) => /^core\.hookspath(?:=|$)/i.test(value ?? ''))) return HOOKS;
    if (variables.HUSKY === '0') return HOOKS;

    const folders = options
      .filter(({ name }) => name === '-C')
      .map(({ value = '' }) => this.resolve(value, scope));
    const folder = folders.reduce(enter, scope.folder);
    return this.gitSubcommand(subcommand, rest, scope, folder) ?? this.gitFiles(subcommand, rest);
  }

  gitFiles(subcommand, args) {
    if (NAMING_GIT.includes(subcommand)) return null;
    if (subcommand === 'grep') return this.files(args, PATTERN_PROGRAMS.grep);
    return envFiles(withoutTexts(args, subcommand === 'commit' ? GIT_COMMIT_TEXTS : GIT_TEXTS));
  }

  gitSubcommand(subcommand, rest, scope, folder) {
    if (subcommand === 'commit') return this.commit(rest);
    if (Object.hasOwn(INTEGRATIONS, subcommand ?? '')) {
      return this.integrate(subcommand, rest);
    }
    if (subcommand === 'config') return this.config(rest);
    // Two folders the guard does not know may be different ones.
    const isKnown = folder !== undefined || scope.folder === undefined;
    if (subcommand === 'push') {
      return this.push(rest, () => {
        const known = isKnown ? scope.branches[this.worktreeOf(folder)] : undefined;
        return known ?? (folder === undefined ? '' : this.branchOf(folder));
      });
    }
    if (subcommand === 'switch' || subcommand === 'checkout') {
      const branch = this.switchedTo(rest);
      if (branch !== undefined && isKnown) {
        scope.branches = { ...scope.branches, [this.worktreeOf(folder)]: branch };
      }
    }
    return null;
  }

  commit(args) {
    const valued =
      '-m -F -C -c -t --message --file --author --date --template --reuse-message --reedit-message ' +
      '--fixup --squash --cleanup --trailer --pathspec-from-file';
    const { options } = parseArguments(args, {
      valued: valued.split(' '),
      attached: ['-S', '-u'],
    });
    return this.skipsHooks(options) || has(options, '-n') ? HOOKS : null;
  }

  /** `merge`, `pull`, `rebase` and `am`: `-n` skips the hooks only in the last one. */
  integrate(subcommand, args) {
    const { options } = parseArguments(args, INTEGRATIONS[subcommand]);
    const skips = this.skipsHooks(options) || (subcommand === 'am' && has(options, '-n'));
    return skips ? HOOKS : null;
  }

  /** Every worktree of a repository shares its config, so this setting stops the hooks in all. */
  config(args) {
    const { options, operands } = parseArguments(args, {
      valued: ['-f', '--file', '--blob', '--type', '--value', '--default', '--comment'],
    });
    const reads = ['--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '-l'];
    if (has(options, ...reads) || ['get', 'list'].includes(operands[0])) return null;

    const actions = ['set', 'unset', 'remove-section', 'rename-section'];
    const action = actions.find((name) => operands[0] === name || has(options, `--${name}`));
    const [key = '', ...values] = operands[0] === action ? operands.slice(1) : operands;
    if (action?.endsWith('-section')) return key.toLowerCase() === 'core' ? HOOKS : null;
    const writes = action || values.length > 0 || has(options, '--unset-all');
    return writes && key.toLowerCase() === 'core.hookspath' ? HOOKS : null;
  }

  /** Git also accepts the unambiguous beginnings of a long option. */
  skipsHooks(options) {
    return options.some(
      ({ name }) => name.startsWith('--no-veri') && '--no-verify'.startsWith(name),
    );
  }

  push(args, currentBranch) {
    const valued = ['-o', '--push-option', '--receive-pack', '--exec', '--repo'];
    const { options, operands } = parseArguments(args, { valued });
    if (this.skipsHooks(options)) return HOOKS;
    if (has(options, '-n', '--dry-run')) return null;

    const refspecs = operands.slice(1);
    const isForced = options.some(({ name }) => name === '-f' || name.startsWith('--force'));
    if (isForced || refspecs.some((refspec) => refspec.startsWith('+'))) return FORCE_PUSH;

    if (has(options, '--all', '--branches', '--mirror')) return PUSH_TO_MAIN;
    if (!refspecs.length) {
      return !has(options, '--tags') && currentBranch() === 'main' ? PUSH_TO_MAIN : null;
    }
    const reachesMain = refspecs.some((refspec) => {
      // `:` alone pushes every branch both sides have.
      if (refspec === ':') return true;
      const target = refspec.slice(refspec.indexOf(':') + 1).replace(/^(?:refs\/)?heads\//, '');
      if (['HEAD', '@'].includes(target)) return currentBranch() === 'main';
      return target === 'main' || target === '*' || target === 'refs/*';
    });
    return reachesMain ? PUSH_TO_MAIN : null;
  }

  /** The branch a `switch` or a `checkout` leaves checked out, or undefined when it changes none. */
  switchedTo(args) {
    const creates = ['-c', '-C', '-b', '-B', '--create', '--force-create', '--orphan'];
    const { options, operands } = parseArguments(args, { valued: creates });
    const created = valueOf(options, ...creates);
    if (created !== undefined) return created;
    return operands.length === 1 && !args.includes('--') ? operands[0] : undefined;
  }

  gh(args, stdin) {
    const valued =
      '-R --repo -b --body -F --body-file -t --subject -A --author-email --match-head-commit';
    const { options, operands } = parseArguments(args, {
      valued: valued.split(' '),
    });
    if (operands[0] === 'api' && changesMain(args.slice(args.indexOf('api') + 1), stdin)) {
      return API_CHANGE;
    }
    const isMerge = operands[0] === 'pr' && operands[1] === 'merge';
    const isAdmin = options.some(({ name, value }) => name === '--admin' && value !== 'false');
    return isMerge && isAdmin ? ADMIN_MERGE : envFiles(withoutTexts(args, GH_TEXTS));
  }
}

/** The MCP server of a tool name, or the whole name when it does not have that shape. */
const serverOf = (toolName) => /^mcp__(.+?)__/.exec(toolName)?.[1] ?? toolName;

/** See decide.d.mts for the types. */
export function decide({
  toolName = '',
  command = '',
  currentBranch = '',
  fromRoot = posix.normalize,
  repositoryRoot = () => '.',
}) {
  if (/mongodb/i.test(serverOf(toolName))) return LOCAL_DATABASE;
  const branchOf = typeof currentBranch === 'function' ? currentBranch : () => currentBranch;
  const guard = new Guard(branchOf, fromRoot, repositoryRoot);
  // `variables` reach the programs a command runs; `assigned` is every value the shell itself knows.
  const scope = {
    folder: '.',
    previous: undefined,
    /** The branch checked out by an earlier command, by worktree. */
    branches: {},
    variables: {},
    assigned: { HOME: '~' },
    /** Whether another command opens the files whose names the current one prints. */
    namesAreOpened: false,
    depth: 0,
    turns: 1,
  };
  const refusal = Array.isArray(command)
    ? guard.command({ words: command, reads: [], writes: [], stdin: '' }, scope)
    : guard.shell(command, scope);
  return refusal ?? { allow: true };
}
