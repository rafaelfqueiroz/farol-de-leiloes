// DV-38, DV-39, DV-40: the agent procedures and reviewer briefs are written once, in docs/procedures/,
// and each coding-agent harness has only a thin wrapper that points at them. Kept pure so the checks
// themselves are testable.
import { posix } from 'path';

/** The coding-agent harnesses the repository has wrappers for. Adding one here asks for its wrappers. */
export type Harness = 'claudeCode' | 'codex';

export interface AgentProcedure {
  name: string;
  /** Repository-relative path of the text every harness follows. */
  shared: string;
  /** Repository-relative path of each harness's wrapper. */
  wrappers: Record<Harness, string>;
}

const skill = (name: string): AgentProcedure => ({
  name,
  shared: `docs/procedures/${name}.md`,
  wrappers: {
    claudeCode: `.claude/skills/${name}/SKILL.md`,
    codex: `.agents/skills/${name}/SKILL.md`,
  },
});

const reviewer = (area: string): AgentProcedure => ({
  name: `${area}-reviewer`,
  shared: `docs/procedures/reviewers/${area}.md`,
  wrappers: {
    claudeCode: `.claude/agents/${area}-reviewer.md`,
    codex: `.codex/agents/${area}-reviewer.toml`,
  },
});

export const AGENT_PROCEDURES: AgentProcedure[] = [
  skill('pr-review'),
  skill('orchestrate'),
  reviewer('security'),
  reviewer('code'),
  reviewer('plan'),
];

/** The folders the harnesses read wrappers from. They hold nothing but the wrappers listed above. */
export const WRAPPER_FOLDERS = [
  '.claude/agents',
  '.claude/skills',
  '.agents/skills',
  '.codex/agents',
];

/** Files in the wrapper folders that no procedure lists, so that no other check here would read. */
export function findUnlistedWrappers(files: string[], procedures: AgentProcedure[]): string[] {
  const listed = new Set(procedures.flatMap(({ wrappers }) => Object.values(wrappers)));
  return files
    .filter((file) => !listed.has(file))
    .map(
      (file) =>
        `${file}: not in AGENT_PROCEDURES. Put its text in docs/procedures/ and list it there`,
    );
}

/**
 * Files and folders whose Markdown names no coding model (DV-40). To cover more of the repository,
 * add its path here: a folder is scanned with everything below it.
 */
export const NO_MODEL_NAMES_IN: string[] = ['docs/procedures'];

/**
 * A wrapper holds its front matter, the pointer and a few harness mechanics: the longest one today has
 * 15 lines, and the texts they replaced had 87 to 166. A paragraph is one line in this repository's
 * Markdown, so the characters are limited too: a restated step would fit in the lines alone.
 */
export const WRAPPER_BUDGET = { lines: 25, characters: 2500 };

/** The instructions a harness gives its agent: the text after the front matter, or the TOML string. */
export function wrapperInstructions(file: string, content: string): string {
  const pattern = file.endsWith('.toml')
    ? /^developer_instructions = """\n([\s\S]*?)"""/m
    : /^---\n[\s\S]*?\n---\n([\s\S]*)$/;
  return pattern.exec(content)?.[1]?.trim() ?? '';
}

/** A wrapper's first instruction is to read its shared file, named by its exact path. */
export function findPointerProblems(file: string, content: string, shared: string): string[] {
  const [firstLine = ''] = wrapperInstructions(file, content).split('\n');
  return firstLine.startsWith(`Read \`${shared}\` in full and follow it exactly`)
    ? []
    : [`${file}: its first instruction must be "Read \`${shared}\` in full and follow it exactly"`];
}

export function findBudgetProblems(file: string, content: string): string[] {
  const lines = content.trimEnd().split('\n').length;
  const characters = content.length;
  if (lines <= WRAPPER_BUDGET.lines && characters <= WRAPPER_BUDGET.characters) return [];
  return [
    `${file}: ${lines} lines and ${characters} characters, over the wrapper budget of ` +
      `${WRAPPER_BUDGET.lines} and ${WRAPPER_BUDGET.characters}. Move what every harness needs to ` +
      'its shared file in docs/procedures/',
  ];
}

/** Relative Markdown links outside code blocks whose target does not exist. */
export function findBrokenLinks(
  file: string,
  content: string,
  exists: (path: string) => boolean,
): string[] {
  const prose = content.replace(/^```[\s\S]*?^```/gm, '');
  const problems: string[] = [];
  // `[text](target "title")`, and the `[label]: target` definition of a reference-style link.
  const links = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)|^\[[^\]]+\]:\s*(\S+)/gm;
  for (const [, inline, reference] of prose.matchAll(links)) {
    const target = inline ?? reference ?? '';
    if (/^(?:[a-z][a-z+.-]*:|#)/i.test(target)) continue;
    const path = posix.join(posix.dirname(file), target.replace(/#.*$/, ''));
    if (!exists(path)) problems.push(`${file}: the link to ${target} leads nowhere (${path})`);
  }
  return problems;
}

const MODEL_NAME = /\b(?:opus|sonnet|haiku|fable|gpt-[\w.-]*\w)\b/gi;

/** Coding-model and vendor tier names. The product's own AI provider is not one of them. */
export function findModelNames(file: string, content: string): string[] {
  return content
    .split('\n')
    .flatMap((line, index) =>
      [...line.matchAll(MODEL_NAME)].map(
        ([name]) => `${file}:${index + 1}: names the model "${name}"; use a task level (DV-40)`,
      ),
    );
}
