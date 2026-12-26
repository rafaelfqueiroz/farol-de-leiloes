// DV-38, DV-39, DV-40: one text per agent procedure, in docs/procedures/, whatever the harness. The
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
  NO_MODEL_NAMES_IN,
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

  it('every relative link in docs/procedures/ leads to a file', () => {
    const files = markdownFiles('docs/procedures');
    expect(files.length).toBeGreaterThan(AGENT_PROCEDURES.length);
    expect(files.flatMap((file) => findBrokenLinks(file, read(file), exists))).toEqual([]);
  });

  it.each(NO_MODEL_NAMES_IN)('%s names no coding model (DV-40)', (path) => {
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

describe('the safeguards of the PR review stay in its text (DV-38, SC-33)', () => {
  it.each([
    [PR_REVIEW, 'exempt from both'],
    ['docs/guidelines/DEVELOPMENT.md', '| **DV-38** |'],
  ])('%s keeps the instruction files out of the documentation exemption', (file, marker) => {
    const statement = lineWith(read(file), marker);
    expect(findMissingWords(file, statement, [...INSTRUCTION_FILES, 'at any depth'])).toEqual([]);
  });

  it.each([
    [PR_REVIEW, '**If the harness cannot start a separate reviewer,**'],
    ['docs/guidelines/SECURITY.md', '| **SC-33** |'],
  ])('%s gives the manual read to a person, never to the agent', (file, marker) => {
    const words = ['by the owner or another person', 'never by the agent that wrote or reviewed'];
    expect(findMissingWords(file, lineWith(read(file), marker), words)).toEqual([]);
  });

  it('a pass that was not independent or not read-only is said on the PR', () => {
    const publish = sectionOf(read(PR_REVIEW), '5. Publish');
    const words = ['not independent', 'not enforced as read-only', '"blockers"', 'unticked'];
    expect(findMissingWords(PR_REVIEW, publish, words)).toEqual([]);
  });

  it('and is said again when the owner is asked to merge', () => {
    const file = 'docs/procedures/orchestrate-merge-and-deploy.md';
    const words = ['not independent', 'not enforced as read-only', 'pending manual read'];
    expect(findMissingWords(file, sectionOf(read(file), 'Ask'), words)).toEqual([]);
  });

  it('on Codex a pass runs in a read-only session, and the exception has consequences', () => {
    const statement = lineWith(read(CODEX_PR_REVIEW), '**Read-only (step 2):**');
    const words = [
      'run each pass from a session started with `sandbox_mode = "read-only"`',
      'Only if that is impossible',
      'not enforced as read-only',
      '`git status --short`',
      '`git diff --stat`',
    ];
    expect(findMissingWords(CODEX_PR_REVIEW, statement, words)).toEqual([]);
  });

  it('every harness checks the tree after a pass', () => {
    const statement = lineWith(read(PR_REVIEW), '**After each pass,');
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
  ])(
    '%s gives the reviewer its brief from the base, not from the change',
    (file, marker, brief) => {
      expect(findMissingWords(file, lineWith(read(file), marker), [brief])).toEqual([]);
    },
  );

  it('the brief on main is tried before the version of the PR itself', () => {
    const order = lineWith(read(PR_REVIEW), '**The brief comes from the base');
    const [main, own] = [order.indexOf('`origin/main`'), order.indexOf('`git show <head>')];
    expect(main).toBeGreaterThan(-1);
    expect(own).toBeGreaterThan(main);
  });

  it.each(REVIEWERS.flatMap(({ wrappers }) => Object.values(wrappers)))(
    '%s follows the revision of the brief the caller names',
    (file) => {
      const [pointer = ''] = wrapperInstructions(file, read(file)).split('\n');
      const words = [
        'the revision the caller names',
        'the working tree',
        'If you cannot read it, stop',
      ];
      expect(findMissingWords(file, pointer, words)).toEqual([]);
    },
  );

  it.each(['.claude/skills/pr-review/SKILL.md', CODEX_PR_REVIEW])(
    "%s itself refuses to run from a fork's checkout, whose procedure may be changed",
    (file) => {
      const [pointer = ''] = wrapperInstructions(file, read(file)).split('\n');
      const words = ['belongs to a fork', '`isCrossRepository`', 'stop', 'a checkout of `main`'];
      expect(findMissingWords(file, pointer, words)).toEqual([]);
    },
  );

  it('on Codex, with no model approved, the owner is asked before the security pass (DV-40)', () => {
    const statement = lineWith(read(CODEX_PR_REVIEW), '**Models (DV-40):**');
    const words = ['If none was approved, ask the owner', 'Deep', 'before the security pass'];
    expect(findMissingWords(CODEX_PR_REVIEW, statement, words)).toEqual([]);
  });

  it('a security review is Deep in ad-hoc work too, and each report names its model (DV-40)', () => {
    const guideline = 'docs/guidelines/DEVELOPMENT.md';
    const rule = lineWith(read(guideline), '| **DV-40** |');
    const level = lineWith(read(PR_REVIEW), '**Level (DV-40).**');
    expect([
      ...findMissingWords(guideline, rule, ['asks the owner which model meets Deep']),
      ...findMissingWords(PR_REVIEW, level, ['name the model', 'ask the owner']),
    ]).toEqual([]);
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
  it.each(['opus', 'Sonnet', 'HAIKU', 'fable', 'gpt-5.1-codex', 'claude-opus-9'])(
    'finds %s',
    (name) => {
      expect(findModelNames('x.md', `First line.\nUse ${name} here.`)).toHaveLength(1);
    },
  );

  it('says which line and which name', () => {
    expect(findModelNames('x.md', 'First line.\nUse Sonnet.')).toEqual([
      'x.md:2: names the model "Sonnet"; use a task level (DV-40)',
    ]);
  });

  it("ignores levels, harnesses, longer words and the product's own AI provider", () => {
    const content = 'Deep work in Claude Code or Codex; octopuses, fables; Gemini on Vertex AI.';
    expect(findModelNames('x.md', content)).toEqual([]);
  });
});
