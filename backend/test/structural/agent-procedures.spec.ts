// DV-38 to DV-41: one text per agent procedure, in docs/procedures/, whatever the harness. The
// wrappers of Claude Code and Codex once held full copies, which drifted apart; this keeps each one a
// pointer to the shared file.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, posix } from 'path';
import {
  AGENT_PROCEDURES,
  AGENTS_MD_MAX_BYTES,
  CLAUDE_MD_BUDGET,
  countRuleDefinitions,
  findBrokenLinks,
  findBudgetProblems,
  findEditingTools,
  findImportProblems,
  findMissingWords,
  findModelNames,
  findPointerProblems,
  findSandboxKeys,
  findSizeProblems,
  findUnlistedWrappers,
  INSTRUCTION_FILES,
  lineWith,
  LINKS_WORK_IN,
  NO_MODEL_NAMES_IN,
  PRODUCT_AI_STATEMENTS,
  sectionOf,
  WRAPPER_BUDGET,
  WRAPPER_FOLDERS,
  wrapperInstructions,
  wrapperSetting,
} from './agent-procedures-check.js';

const root = join(import.meta.dirname, '..', '..', '..');
const exists = (path: string): boolean => existsSync(join(root, path));
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

/** Every file below a repository-relative folder. Finder's dotfiles are not part of the repository. */
function filesBelow(folder: string): string[] {
  return readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
    .map((name) => posix.join(folder, name))
    .filter((path) => !posix.basename(path).startsWith('.') && statSync(join(root, path)).isFile());
}

/** The Markdown files at or below a repository-relative path. A path that is gone fails the test. */
function markdownFiles(path: string): string[] {
  if (!statSync(join(root, path)).isDirectory()) return [path];
  return filesBelow(path).filter((file) => file.endsWith('.md'));
}

describe('agent procedures live once, in docs/procedures/ (DV-38, DV-39)', () => {
  describe.each(AGENT_PROCEDURES)('$name', ({ shared, wrappers }) => {
    it('has its shared file', () => {
      expect(exists(shared), shared).toBe(true);
    });

    it.each(Object.entries(wrappers))('%s has a thin wrapper that points at it', (_, wrapper) => {
      expect(exists(wrapper), `${wrapper} is missing`).toBe(true);
      const content = read(wrapper);
      expect([
        ...findPointerProblems(wrapper, content, shared),
        ...findBudgetProblems(wrapper, content),
      ]).toEqual([]);
    });
  });

  it('the wrapper folders hold no other file', () => {
    expect(findUnlistedWrappers(WRAPPER_FOLDERS.flatMap(filesBelow), AGENT_PROCEDURES)).toEqual([]);
  });

  it.each(LINKS_WORK_IN)('every relative link in %s leads to a file', (path) => {
    const files = markdownFiles(path);
    expect(files).not.toEqual([]);
    expect(files.flatMap((file) => findBrokenLinks(file, read(file), exists))).toEqual([]);
  });

  it.each(NO_MODEL_NAMES_IN)('%s names no coding model or model vendor (DV-40)', (path) => {
    const files = markdownFiles(path);
    expect(files).not.toEqual([]);
    expect(files.flatMap((file) => findModelNames(file, read(file)))).toEqual([]);
  });
});

describe('AGENTS.md is the one instruction file for every harness (DV-40)', () => {
  it('CLAUDE.md imports it and adds only what is specific to Claude Code', () => {
    const content = read('CLAUDE.md');
    expect([
      ...findImportProblems(content),
      ...findBudgetProblems('CLAUDE.md', content, CLAUDE_MD_BUDGET),
    ]).toEqual([]);
  });

  it('fits in what Codex loads', () => {
    expect(findSizeProblems(read('AGENTS.md'))).toEqual([]);
  });

  it('says where the procedures are', () => {
    expect(read('AGENTS.md')).toContain('](docs/procedures/README.md)');
  });

  it('leaves the task levels to one rule, DV-40 in DEVELOPMENT.md', () => {
    expect(countRuleDefinitions(read('docs/guidelines/DEVELOPMENT.md'), 'DV-40')).toBe(1);
  });
});

const REVIEWERS = AGENT_PROCEDURES.filter(({ name }) => name.endsWith('-reviewer'));
const PR_REVIEW = 'docs/procedures/pr-review.md';
const CODEX_PR_REVIEW = '.agents/skills/pr-review/SKILL.md';

describe('the PR review still names its safeguards (DV-38, SC-33)', () => {
  it.each([
    [PR_REVIEW, 'exempt'],
    ['docs/guidelines/DEVELOPMENT.md', '| **DV-38** |'],
  ])('%s still names what is never exempt where it exempts documentation', (file, marker) => {
    const statement = lineWith(read(file), marker);
    const words = [...INSTRUCTION_FILES, 'any depth', '`docs/procedures/`', '`docs/guidelines/`'];
    expect(findMissingWords(file, statement, words)).toEqual([]);
  });

  it.each([
    [PR_REVIEW, 'separate reviewer'],
    ['docs/guidelines/SECURITY.md', '| **SC-33** |'],
  ])('%s still mentions that a person does the manual read, not the agent', (file, marker) => {
    const words = ['manual read', 'another person', 'never by the agent'];
    expect(findMissingWords(file, lineWith(read(file), marker), words)).toEqual([]);
  });

  it('publishing still mentions a pass that was not independent or not read-only', () => {
    const publish = sectionOf(read(PR_REVIEW), '5. Publish');
    const words = ['not independent', 'read-only', '"blockers"', 'unticked'];
    expect(findMissingWords(PR_REVIEW, publish, words)).toEqual([]);
  });

  it('asking for the merge still mentions it, and the pending manual read', () => {
    const file = 'docs/procedures/orchestrate-merge-and-deploy.md';
    const words = ['not independent', 'read-only', 'manual read'];
    expect(findMissingWords(file, sectionOf(read(file), 'Ask'), words)).toEqual([]);
  });

  it('the Codex wrapper still says who opens the read-only session, and names the check of the tree', () => {
    const statement = lineWith(read(CODEX_PR_REVIEW), '**Read-only (step 2):**');
    const words = [
      '`sandbox_mode = "read-only"`',
      'owner',
      'paste',
      '`security-reviewer`',
      'unchanged',
      'not enforced',
      '"blockers"',
      '`git status --short`',
      '`git diff --stat`',
    ];
    expect(findMissingWords(CODEX_PR_REVIEW, statement, words)).toEqual([]);
  });

  it('the Codex orchestrate wrapper still says who opens the read-only plan review (DV-39)', () => {
    const file = '.agents/skills/orchestrate/SKILL.md';
    const statement = lineWith(read(file), '**Plan review (step 4):**');
    const words = [
      ...['`sandbox_mode = "read-only"`', 'owner', 'paste', '`plan-reviewer`', 'unchanged'],
      ...['wiki', 'not enforced'],
    ];
    expect(findMissingWords(file, statement, words)).toEqual([]);
  });

  it('the procedure still names the commands that check the tree after a pass', () => {
    const statement = lineWith(read(PR_REVIEW), 'After each pass');
    const words = ['`git status --short`', '`git diff --stat`', 'discard'];
    expect(findMissingWords(PR_REVIEW, statement, words)).toEqual([]);
  });

  it('no Codex agent file sets sandbox_mode, which Codex ignores there', () => {
    const files = filesBelow('.codex/agents');
    expect(files).not.toEqual([]);
    expect(files.flatMap((file) => findSandboxKeys(file, read(file)))).toEqual([]);
  });

  it.each([
    [PR_REVIEW, 'Brief: ', 'git show origin/<base>:docs/procedures/reviewers/<security|code>.md'],
    [
      'docs/procedures/orchestrate.md',
      '1. **Review.**',
      'git show origin/main:docs/procedures/reviewers/plan.md',
    ],
  ])('%s still names the revision the reviewer reads its brief at', (file, marker, brief) => {
    expect(findMissingWords(file, lineWith(read(file), marker), [brief])).toEqual([]);
  });

  it('the brief on main is still named before the version of the PR itself', () => {
    const order = lineWith(read(PR_REVIEW), '`git show <head>');
    const [main, own] = [order.indexOf('`origin/main`'), order.indexOf('`git show <head>')];
    expect(main).toBeGreaterThan(-1);
    expect(own).toBeGreaterThan(main);
  });

  it.each(REVIEWERS.flatMap(({ wrappers }) => Object.values(wrappers)))(
    '%s still names the revision of the brief, and stops without it',
    (file) => {
      const [pointer = ''] = wrapperInstructions(file, read(file)).split('\n');
      const words = ['`git show <revision>:', 'caller', 'working tree', 'stop'];
      expect(findMissingWords(file, pointer, words)).toEqual([]);
    },
  );

  it.each(['.claude/skills/pr-review/SKILL.md', CODEX_PR_REVIEW])(
    "%s still names the check for a fork's checkout, before the pointer is followed",
    (file) => {
      const [pointer = ''] = wrapperInstructions(file, read(file)).split('\n');
      const words = [
        ...['fork', '`isCrossRepository`', '`refs/pull/`', '`git branch --show-current`'],
        ...['stop', '`main`'],
      ];
      expect(findMissingWords(file, pointer, words)).toEqual([]);
    },
  );

  it('the Codex wrapper still mentions asking the owner for the model of a Deep pass (DV-40)', () => {
    const statement = lineWith(read(CODEX_PR_REVIEW), '**Models (DV-40):**');
    const words = ['ask the owner', 'Deep', 'security pass'];
    expect(findMissingWords(CODEX_PR_REVIEW, statement, words)).toEqual([]);
  });

  it('the rule and the procedure still mention asking for the model of a Deep pass (DV-40)', () => {
    const guideline = 'docs/guidelines/DEVELOPMENT.md';
    const rule = lineWith(read(guideline), '| **DV-40** |');
    const level = lineWith(read(PR_REVIEW), '**Level (DV-40).**');
    expect([
      ...findMissingWords(guideline, rule, ['asks the owner', 'Ad-hoc work', 'always Deep']),
      ...findMissingWords(PR_REVIEW, level, ['always Deep', 'name the model', 'ask the owner']),
    ]).toEqual([]);
  });
});

describe('approved models still belong to levels, and working tasks to sub-agents (DV-39, DV-40)', () => {
  const PLAN_TEMPLATE = 'docs/plans/TEMPLATE.md';
  const ORCHESTRATE = 'docs/procedures/orchestrate.md';
  const SESSION_BRIEF = 'docs/procedures/orchestrate-session-brief.md';

  it('the plan template still has a level per task, and one table of models per level', () => {
    const tasks = sectionOf(read(PLAN_TEMPLATE), '4. Tasks');
    const taskTable = lineWith(tasks, '| Done | Task |');
    expect(findMissingWords(PLAN_TEMPLATE, taskTable, ['| Level |'])).toEqual([]);
    expect(taskTable).not.toContain('Model');
    const levelTable = lineWith(tasks, '| Level | Used for');
    const columns = ['Model and effort', 'Cost reason'];
    expect(findMissingWords(PLAN_TEMPLATE, levelTable, columns)).toEqual([]);
  });

  it.each([
    ORCHESTRATE,
    ...AGENT_PROCEDURES.filter(({ name }) => name === 'orchestrate').flatMap(({ wrappers }) =>
      Object.values(wrappers),
    ),
  ])('%s still mentions a sub-agent for each working task, on its approved model', (file) => {
    const statement = lineWith(read(file), '**Working tasks');
    const words = ['sub-agent', 'model', 'effort', 'level', 'DV-40'];
    expect(findMissingWords(file, statement, words)).toEqual([]);
  });

  it('the session brief still names the models per level, and the sub-agents that use them', () => {
    const brief = read(SESSION_BRIEF);
    expect([
      ...findMissingWords(SESSION_BRIEF, lineWith(brief, '(DV-40)'), ['level', 'effort']),
      ...findMissingWords(SESSION_BRIEF, lineWith(brief, 'working task'), ['sub-agent', 'level']),
    ]).toEqual([]);
  });

  it('the procedure still asks for the model of the issue sessions before it writes a plan', () => {
    const scope = sectionOf(read(ORCHESTRATE), '1. Work out the scope');
    const question = lineWith(scope, 'first question');
    const words = ['issue sessions', 'model and effort', 'Deep', 'DV-40'];
    expect(findMissingWords(ORCHESTRATE, question, words)).toEqual([]);
  });

  it('the rule still names the level of a task, the model of a level and the sub-agents', () => {
    const guideline = 'docs/guidelines/DEVELOPMENT.md';
    const rule = lineWith(read(guideline), '| **DV-40** |');
    const words = ["each task's level", 'for each level', 'sub-agent'];
    expect(findMissingWords(guideline, rule, words)).toEqual([]);
  });
});

describe('the local main is still fast-forwarded after a merge, and never forced (DV-41)', () => {
  const MERGE = 'docs/procedures/orchestrate-merge-and-deploy.md';
  const GUIDELINE = 'docs/guidelines/DEVELOPMENT.md';
  const HEADING = 'Update the local `main`';
  // The anchor GitHub gives that heading. The link check does not read anchors, so this one is pinned.
  const LINK = 'orchestrate-merge-and-deploy.md#update-the-local-main';
  const update = (): string => sectionOf(read(MERGE), HEADING);

  it('the merge procedure still has the step, between the merge and the deploy', () => {
    const headings = read(MERGE)
      .split('\n')
      .filter((line) => line.startsWith('## '));
    // Only these three, next to each other and in this order: another section may come or go.
    const merge = headings.indexOf('## Merge');
    const three = merge < 0 ? [] : headings.slice(merge, merge + 3);
    expect(three).toEqual(['## Merge', `## ${HEADING}`, '## Follow the deploy']);
  });

  it('it still names the commands that find the checkout of main and fast-forward it', () => {
    // The command of step 3, whole: the check, `&&` and the merge with both flags. In halves, a
    // section with the flags on an unchecked merge and the check on a merge without them would pass.
    // A merge moves the branch the folder has checked out, whatever its name: a folder that was
    // switched after it was found would have another branch moved. With git's defaults a
    // fast-forward overwrites ignored files without a word, and with `merge.autoStash` it stashes
    // local changes: neither is "never discards local work" (DV-41).
    const merge =
      '[ "$(git -C "<folder>" branch --show-current)" = main ] && ' +
      'git -C "<folder>" merge --ff-only --no-overwrite-ignore --no-autostash origin/main';
    const words = [
      'git fetch origin --prune',
      'git worktree list --porcelain',
      merge,
      'git fetch origin main:main',
    ];
    expect(findMissingWords(MERGE, update(), words)).toEqual([]);
  });

  it('it still says what a failed check means, and to keep both flags', () => {
    const failed = lineWith(update(), 'no longer on `main`');
    const words = ['nothing is merged', 'go back to step 2', 'Keep both flags'];
    expect(findMissingWords(MERGE, failed, words)).toEqual([]);
  });

  it('it still says that the update is never forced, and that the owner is told what blocks it', () => {
    const never = lineWith(update(), '**Never make it pass another way.**');
    const forbidden = ['No stash', '`checkout`', '`restore`', '`reset` in that folder', '`clean`'];
    // The ways to move `main` over commits of its own, which git does not refuse (DV-41).
    const moved = [
      'no `reset` of `main`',
      '`branch -f`',
      '`switch -C`',
      '`checkout -B`',
      '`update-ref`',
      'no forced fetch',
    ];
    const forced = ['`+main:main`', '`--force`', '`--update-head-ok`'];
    const kept = ['untracked or ignored files', 'no merge commit', 'no rebase of `main`'];
    const blocked = ['ignored files would be overwritten', 'moving or removing files'];
    const refused = ['stop', 'tell the owner', 'leave the checkout as it is', 'do none of them'];
    const words = [...forbidden, ...moved, ...forced, ...kept, ...blocked, ...refused];
    expect(findMissingWords(MERGE, never, words)).toEqual([]);
  });

  it('where the session cannot write, the owner still gets the fetch before the command', () => {
    // Without the fetch, `origin/main` is where it was before the merge: the command of step 3
    // answers "Already up to date" and `main` stays behind (DV-41).
    const never = lineWith(update(), 'cannot write');
    const fallback = never.slice(never.indexOf('Where the session cannot write'));
    const words = ['both commands, in order', '`git fetch origin --prune`', 'step 3'];
    expect(findMissingWords(MERGE, fallback, words)).toEqual([]);
  });

  it('it still leaves `npm ci` in the checkout of main to the owner', () => {
    const lockfile = lineWith(update(), 'package-lock.json');
    const words = [
      "git diff --name-only <old>..<new> -- '*package-lock.json'",
      '`npm ci`',
      'Never run it',
    ];
    expect(findMissingWords(MERGE, lockfile, words)).toEqual([]);
  });

  it('it still says what the step leaves alone', () => {
    const limits = lineWith(update(), '**What it is not.**');
    const words = ['no branch other than `main`', 'pushes nothing', 'removes no worktree'];
    expect(findMissingWords(MERGE, limits, words)).toEqual([]);
  });

  it('the report on the deploy still says whether the local main was updated', () => {
    const report = lineWith(sectionOf(read(MERGE), 'Follow the deploy'), 'what is live');
    expect(findMissingWords(MERGE, report, ['local `main`', 'what blocked it'])).toEqual([]);
  });

  it('the rule is DV-41, defined once, and still names the limits and the procedure', () => {
    const guideline = read(GUIDELINE);
    expect(countRuleDefinitions(guideline, 'DV-41')).toBe(1);
    const rule = lineWith(guideline, '| **DV-41** |');
    // The row says what must hold. The commands and the lists of what is forbidden are written once,
    // in the steps it links, and pinned there. Phrases, not single words: a row cut down to one
    // "never" would still hold the word.
    const words = [
      'fast-forwards the local `main` to `origin/main`',
      LINK,
      'changes nothing else in that checkout',
      'Fast-forward only',
      'the command the steps give, its check and flags included',
      'never discards, stashes, moves or overwrites local work',
      'ignored files included',
      'moves `main` no other way',
      'it stops',
      'tells the owner which files or commits block',
      'leaves the checkout as it is',
      'when a lockfile changed',
      'only when asked',
    ];
    expect(findMissingWords(GUIDELINE, rule, words)).toEqual([]);
  });

  it('AGENTS.md still cites the rule, with the procedure', () => {
    const line = lineWith(read('AGENTS.md'), 'DV-41');
    // This is the line every agent loads, so it keeps the limit itself and not only the word "never".
    const words = [
      'fast-forward the local `main`',
      // "Nothing else" is about that checkout: after a merge the deploy is still followed.
      'changing nothing else in that checkout',
      'never discard local work',
      'report what blocks it',
      `docs/procedures/${LINK}`,
    ];
    expect(findMissingWords('AGENTS.md', line, words)).toEqual([]);
  });
});

describe('the reviewer wrappers keep what limits a reviewer (DV-38, SC-33)', () => {
  it.each(REVIEWERS.map(({ wrappers }) => wrappers.claudeCode))(
    '%s gives the reviewer a list of tools, with none that edits',
    (file) => {
      expect(findEditingTools(file, read(file))).toEqual([]);
    },
  );

  it.each(
    REVIEWERS.flatMap(({ name, wrappers }) =>
      Object.values(wrappers).map((file): [string, string] => [file, name]),
    ),
  )('%s is named %s, as the wrappers that spawn it say', (file, name) => {
    expect(wrapperSetting(file, read(file), 'name')).toBe(name);
    const caller = name === 'plan-reviewer' ? 'orchestrate' : 'pr-review';
    const callers = AGENT_PROCEDURES.filter((procedure) => procedure.name === caller);
    const texts = callers.flatMap(({ wrappers }) => Object.values(wrappers)).map(read);
    expect(texts).toHaveLength(2);
    for (const text of texts) expect(text).toContain(`\`${name}\``);
  });

  // The shared docs name no model, but this wrapper is Claude Code's own file, where the level gets one.
  // DV-40 makes a security review always Deep, and the owner decided on 2026-12-25 that on Claude Code
  // it runs on the strongest model. Changing this line needs a new decision of the owner.
  it('the security reviewer of Claude Code runs on the strongest model (DV-40)', () => {
    const file = '.claude/agents/security-reviewer.md';
    expect(wrapperSetting(file, read(file), 'model')).toBe('opus');
  });
});

const SHARED = 'docs/procedures/reviewers/code.md';
const POINTER = `Read \`${SHARED}\` in full and follow it exactly, before anything else.`;
const markdownWrapper = (body: string): string => `---\nname: x\nmodel: y\n---\n\n${body}\n`;
const tomlWrapper = (body: string): string =>
  `name = "x"\n# a comment\ndeveloper_instructions = """\n${body}\n"""\n`;

describe('findPointerProblems', () => {
  it('accepts a wrapper that starts with its shared file, in Markdown and in TOML', () => {
    expect(findPointerProblems('w.md', markdownWrapper(POINTER), SHARED)).toEqual([]);
    expect(findPointerProblems('w.toml', tomlWrapper(POINTER), SHARED)).toEqual([]);
  });

  it.each([
    ['another shared file', POINTER.replace('code.md', 'plan.md')],
    ['a path that only contains it', POINTER.replace('docs/', '../docs/')],
    ['a pointer that is not the first instruction', `Review the change.\n\n${POINTER}`],
    ['no instructions', ''],
  ])('rejects %s', (_, body) => {
    const message =
      'its first instruction must be ' + `"Read \`${SHARED}\` in full and follow it exactly"`;
    expect(findPointerProblems('w.md', markdownWrapper(body), SHARED)).toEqual([
      `w.md: ${message}`,
    ]);
    expect(findPointerProblems('w.toml', tomlWrapper(body), SHARED)).toEqual([
      `w.toml: ${message}`,
    ]);
  });

  it('does not take a pointer in the front matter or in a TOML comment for an instruction', () => {
    expect(findPointerProblems('w.md', `---\n${POINTER}\n---\n`, SHARED)).toHaveLength(1);
    expect(findPointerProblems('w.toml', `# ${POINTER}\nname = "x"\n`, SHARED)).toHaveLength(1);
  });
});

describe('wrapperSetting', () => {
  it('reads the front matter and the TOML keys, never the instructions', () => {
    expect(wrapperSetting('w.md', markdownWrapper('model: z'), 'model')).toBe('y');
    expect(wrapperSetting('w.toml', tomlWrapper('name = "z"'), 'name')).toBe('x');
    expect(wrapperSetting('w.md', markdownWrapper('tools: Edit'), 'tools')).toBe('');
    expect(wrapperSetting('w.toml', tomlWrapper('model = "z"'), 'model')).toBe('');
  });
});

describe('findEditingTools', () => {
  const withTools = (line: string): string => `---\nname: x\n${line}---\n\n${POINTER}\n`;

  it('accepts a list with no editing tool', () => {
    expect(findEditingTools('w.md', withTools('tools: Read, Grep, Glob, Bash\n'))).toEqual([]);
  });

  it.each(['Edit', 'Write', 'NotebookEdit', '*'])('rejects %s', (tool) => {
    expect(findEditingTools('w.md', withTools(`tools: Read, ${tool}\n`))).toEqual([
      `w.md: remove ${tool} from its tools: a reviewer only reads (DV-38)`,
    ]);
  });

  it('rejects a wrapper with no tools line, which gets every tool', () => {
    const real = read('.claude/agents/security-reviewer.md');
    const withoutTools = real.replace(/^tools:.*\n/m, '');
    expect(withoutTools).not.toBe(real);
    for (const content of [withoutTools, withTools('')]) {
      const [problem, ...others] = findEditingTools('w.md', content);
      expect(problem).toContain('no tools line');
      expect(others).toEqual([]);
    }
  });
});

describe('findSandboxKeys', () => {
  it.each(['sandbox_mode = "read-only"', '"sandbox_mode"="read-only"'])('rejects %j', (key) => {
    const [problem, ...others] = findSandboxKeys('w.toml', `${key}\n${tomlWrapper(POINTER)}`);
    expect(problem).toContain('Codex ignores it in an agent file');
    expect(others).toEqual([]);
    expect(findSandboxKeys('w.toml', `${tomlWrapper(POINTER)}${key}\n`)).toHaveLength(1);
  });

  it('accepts the words in a comment or in the instructions', () => {
    const content = `# sandbox_mode = "x" is ignored\n${tomlWrapper('sandbox_mode = "read-only"')}`;
    expect(findSandboxKeys('w.toml', content)).toEqual([]);
  });
});

describe('findUnlistedWrappers', () => {
  it('names a file that no procedure lists, such as a copy of a step beside a wrapper', () => {
    const wrappers = {
      claudeCode: '.claude/skills/x/SKILL.md',
      codex: '.agents/skills/x/SKILL.md',
    };
    const procedures = [{ name: 'x', shared: 'docs/procedures/x.md', wrappers }];
    const extra = '.claude/skills/x/references/steps.md';
    expect(findUnlistedWrappers([wrappers.claudeCode, extra], procedures)).toEqual([
      `${extra}: not in AGENT_PROCEDURES. Put its text in docs/procedures/ and list it there`,
    ]);
  });
});

describe('wrapperInstructions', () => {
  it('returns the text the agent is given, without the metadata', () => {
    expect(wrapperInstructions('w.md', markdownWrapper('One.\n\nTwo.'))).toBe('One.\n\nTwo.');
    expect(wrapperInstructions('w.toml', tomlWrapper('One.\n\nTwo.'))).toBe('One.\n\nTwo.');
  });
});

describe('findBudgetProblems', () => {
  it('accepts a wrapper at the limit', () => {
    expect(findBudgetProblems('w.md', 'x\n'.repeat(WRAPPER_BUDGET.lines))).toEqual([]);
    expect(findBudgetProblems('w.md', 'x'.repeat(WRAPPER_BUDGET.characters))).toEqual([]);
  });

  it('rejects one line too many, and says where the text belongs', () => {
    const problems = findBudgetProblems('w.md', 'x\n'.repeat(WRAPPER_BUDGET.lines + 1));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('Move what every harness needs to its shared file');
  });

  it('applies the budget it is given', () => {
    const [problem] = findBudgetProblems(
      'CLAUDE.md',
      'x\n'.repeat(CLAUDE_MD_BUDGET.lines + 1),
      CLAUDE_MD_BUDGET,
    );
    expect(problem).toContain('Move what every harness needs to AGENTS.md');
  });

  it('rejects a step restated in one long line', () => {
    expect(findBudgetProblems('w.md', 'x'.repeat(WRAPPER_BUDGET.characters + 1))).toHaveLength(1);
  });
});

describe('findImportProblems', () => {
  it('accepts the import on the first line', () => {
    expect(findImportProblems('@AGENTS.md\n\n## Claude Code only\n')).toEqual([]);
  });

  it.each(['# CLAUDE.md\n\n@AGENTS.md\n', '`@AGENTS.md`\n', '@AGENTS.md and more\n', ''])(
    'rejects %j',
    (content) => {
      expect(findImportProblems(content)).toHaveLength(1);
    },
  );
});

describe('findSizeProblems', () => {
  it('counts bytes, and accepts only less than the limit', () => {
    expect(findSizeProblems('x'.repeat(AGENTS_MD_MAX_BYTES - 1))).toEqual([]);
    expect(findSizeProblems('x'.repeat(AGENTS_MD_MAX_BYTES))).toHaveLength(1);
    expect(findSizeProblems('—'.repeat(AGENTS_MD_MAX_BYTES / 2))).toHaveLength(1);
  });
});

describe('countRuleDefinitions', () => {
  it('counts the rows that define the rule, not the ones that cite it', () => {
    const rows = '| **DV-39** | A plan has levels (DV-40). |\n| **DV-40** | Levels.   |\n';
    expect(countRuleDefinitions(rows, 'DV-40')).toBe(1);
    expect(countRuleDefinitions(rows + rows, 'DV-40')).toBe(2);
    expect(countRuleDefinitions(rows, 'DV-4')).toBe(0);
  });
});

describe('findBrokenLinks', () => {
  const known = (path: string): boolean => path === 'docs/plans/README.md';

  it('resolves a link from the folder of its file, and ignores the anchor', () => {
    const content = '[a](../plans/README.md) and [b](../plans/README.md#files)';
    expect(findBrokenLinks('docs/procedures/x.md', content, known)).toEqual([]);
  });

  it('names a link that leads nowhere', () => {
    const content = '[a](../plans/README.md) and [b](plans/README.md)';
    expect(findBrokenLinks('docs/procedures/x.md', content, known)).toEqual([
      'docs/procedures/x.md: the link to plans/README.md leads nowhere (docs/procedures/plans/README.md)',
    ]);
  });

  it.each(['[a](nowhere.md "Title")', 'See [a][1].\n\n[1]: nowhere.md'])('reads %j', (content) => {
    expect(findBrokenLinks('docs/procedures/x.md', content, known)).toHaveLength(1);
  });

  it('leaves web links, anchors and code blocks alone', () => {
    const content = '[a](https://example.com/x) [b](#here)\n```markdown\n[c](nowhere.md)\n```\n';
    expect(findBrokenLinks('docs/procedures/x.md', content, known)).toEqual([]);
  });
});

describe('sectionOf', () => {
  it('returns the text of one section, and nothing when its heading is gone', () => {
    const content = '# Title\n\n## Ask\nOne.\n### More\nTwo.\n## Merge\nThree.\n';
    expect(sectionOf(content, 'Ask')).toBe('One.\n### More\nTwo.');
    expect(sectionOf(content, 'Merge')).toBe('Three.\n');
    expect(sectionOf(content, 'As')).toBe('');
  });
});

describe('lineWith', () => {
  it('returns the whole line, and nothing when the marker is gone', () => {
    expect(lineWith('One.\n- Two: exempt.\nThree.', 'exempt')).toBe('- Two: exempt.');
    expect(lineWith('One.', 'exempt')).toBe('');
  });
});

describe('findMissingWords', () => {
  it('names each word that is gone, and all of them when the statement is', () => {
    expect(findMissingWords('x.md', 'one two', ['one', 'two'])).toEqual([]);
    expect(findMissingWords('x.md', 'one', ['one', 'two'])).toEqual([
      'x.md: it no longer says "two"',
    ]);
    expect(findMissingWords('x.md', '', ['one', 'two'])).toHaveLength(2);
  });
});

describe('findModelNames', () => {
  it.each([
    ...['opus', 'Sonnet', 'HAIKU', 'fable', 'claude-opus-9', 'Claude 4.5', 'claude-3-7'],
    ...['gpt-5.1-codex', 'GPT 5', 'gpt-oss', 'o3', 'o4-mini', 'codex-mini', 'codex-mini-latest'],
    ...['DeepSeek', 'qwen3-coder', 'Codestral', 'Llama 4', 'grok-4', 'Kimi'],
    ...['Anthropic', 'OpenAI', 'xAI', 'Mistral'],
  ])('finds %s', (name) => {
    expect(findModelNames('x.md', `First line.\nUse ${name} here.`)).toHaveLength(1);
  });

  it('finds each name in a line', () => {
    expect(findModelNames('x.md', 'Use Anthropic, OpenAI o3 or codex-mini.')).toHaveLength(4);
  });

  it.each(PRODUCT_AI_STATEMENTS)(
    'allows a vendor in "$marker", never a coding model',
    (allowed) => {
      const { file, marker } = allowed;
      expect(findModelNames(file, `${marker} OpenAI, Anthropic.`)).toEqual([]);
      expect(findModelNames(file, `${marker} Sonnet.`)).toHaveLength(1);
      expect(findModelNames(file, 'Elsewhere: OpenAI.')).toHaveLength(1);
      expect(findModelNames('x.md', `${marker} OpenAI.`)).toHaveLength(1);
    },
  );

  it.each(PRODUCT_AI_STATEMENTS)('$file still has the statement "$marker"', ({ file, marker }) => {
    expect(lineWith(read(file), marker)).not.toBe('');
  });

  it('says which line and which name', () => {
    expect(findModelNames('x.md', 'First line.\nUse Sonnet.')).toEqual([
      'x.md:2: names the model or vendor "Sonnet"; use a task level (DV-40)',
    ]);
  });

  it("ignores levels, harnesses, longer words and the product's own AI provider", () => {
    const content =
      'Deep work in Claude Code or Codex, in .codex/agents/ and .claude/; a Codex custom agent; ' +
      'octopuses, fables; Ollama; Gemini on Google Cloud Vertex AI, `gemini-3.5-flash-lite`.';
    expect(findModelNames('x.md', content)).toEqual([]);
  });
});
