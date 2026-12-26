// DV-38, DV-39, DV-40: one text per agent procedure, in docs/procedures/, whatever the harness. The
// wrappers of Claude Code and Codex once held full copies, which drifted apart; this keeps each one a
// pointer to the shared file.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, posix } from 'path';
import {
  AGENT_PROCEDURES,
  findBrokenLinks,
  findBudgetProblems,
  findModelNames,
  findPointerProblems,
  findUnlistedWrappers,
  NO_MODEL_NAMES_IN,
  WRAPPER_BUDGET,
  WRAPPER_FOLDERS,
  wrapperInstructions,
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

  it('rejects a step restated in one long line', () => {
    expect(findBudgetProblems('w.md', 'x'.repeat(WRAPPER_BUDGET.characters + 1))).toHaveLength(1);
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
