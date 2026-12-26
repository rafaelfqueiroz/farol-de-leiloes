// DV-38, DV-39, DV-40: the agent procedures and reviewer briefs are written once, in docs/procedures/,
// and each coding-agent harness has only a thin wrapper that points at them. In the same way AGENTS.md is
// the one instruction file, and CLAUDE.md imports it. Kept pure so the checks themselves are testable.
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
 * Files and folders whose Markdown names no coding model or model vendor (DV-40). To cover more of the repository,
 * add its path here: a folder is scanned with everything below it.
 */
export const NO_MODEL_NAMES_IN: string[] = [
  'AGENTS.md',
  'docs/guidelines',
  'docs/plans/README.md',
  'docs/plans/TEMPLATE.md',
  'docs/procedures',
];

/**
 * Where every relative link has to work: the procedures, and the files that lead an agent to them.
 * `docs/plans/TEMPLATE.md` is not here: its links are placeholders.
 */
export const LINKS_WORK_IN: string[] = [
  'AGENTS.md',
  'CLAUDE.md',
  'docs/guidelines',
  'docs/plans/README.md',
  'docs/procedures',
];

/** How long a harness-specific file may be, and where the text every harness needs goes instead. */
export interface Budget {
  lines: number;
  characters: number;
  sharedPlace: string;
}

/**
 * A wrapper holds its front matter, the pointer and a few harness mechanics: the longest one today has
 * 15 lines, and the texts they replaced had 87 to 166. A paragraph is one line in this repository's
 * Markdown, so the characters are limited too: a restated step would fit in the lines alone.
 */
export const WRAPPER_BUDGET: Budget = {
  lines: 25,
  characters: 2500,
  sharedPlace: 'its shared file in docs/procedures/',
};

/**
 * CLAUDE.md holds the import and what only Claude Code needs: its commands, its settings, its
 * sub-agents and its models. That takes about 20 lines; the full copy it replaced had 113 lines and
 * 7,200 characters, so a section copied back from AGENTS.md goes over one limit or the other.
 */
export const CLAUDE_MD_BUDGET: Budget = {
  lines: 30,
  characters: 2500,
  sharedPlace: 'AGENTS.md',
};

/** Codex stops adding instruction files once they reach this size (its default limit). */
export const AGENTS_MD_MAX_BYTES = 32 * 1024;

/** Claude Code loads AGENTS.md only through this import, outside backticks and code blocks. */
export function findImportProblems(claudeMd: string): string[] {
  const [firstLine = ''] = claudeMd.split('\n');
  return firstLine === '@AGENTS.md'
    ? []
    : [`CLAUDE.md: its first line must be exactly "@AGENTS.md", not "${firstLine}"`];
}

/** The size of AGENTS.md in bytes, not characters: accents and dashes take two or three. */
export function findSizeProblems(agentsMd: string): string[] {
  const bytes = Buffer.byteLength(agentsMd, 'utf8');
  return bytes < AGENTS_MD_MAX_BYTES
    ? []
    : [`AGENTS.md: ${bytes} bytes; Codex needs it under ${AGENTS_MD_MAX_BYTES}`];
}

/** How many rows of a guideline's rule tables define the rule. Citing it elsewhere does not count. */
export function countRuleDefinitions(guideline: string, rule: string): number {
  return guideline.split('\n').filter((line) => line.startsWith(`| **${rule}** |`)).length;
}

/** The instructions a harness gives its agent: the text after the front matter, or the TOML string. */
export function wrapperInstructions(file: string, content: string): string {
  const pattern = file.endsWith('.toml')
    ? /^developer_instructions = """\n([\s\S]*?)"""/m
    : /^---\n[\s\S]*?\n---\n([\s\S]*)$/;
  return pattern.exec(content)?.[1]?.trim() ?? '';
}

/** A one-line setting of a wrapper, from its front matter or its TOML keys. Empty when it is not set. */
export function wrapperSetting(file: string, content: string, key: string): string {
  const isToml = file.endsWith('.toml');
  const settings = isToml
    ? content.replace(/"""[\s\S]*?"""/g, '""')
    : (/^---\n([\s\S]*?)\n---\n/.exec(content)?.[1] ?? '');
  const line = settings.split('\n').find((text) => text.startsWith(`${key}${isToml ? ' =' : ':'}`));
  const value = line?.slice(line.indexOf(isToml ? '=' : ':') + 1).trim() ?? '';
  return value.replace(/^"(.*)"$/, '$1');
}

const EDITING_TOOLS = ['Edit', 'Write', 'NotebookEdit', '*'];

/**
 * The `tools` line of a Claude Code sub-agent is what takes the editing tools away from a reviewer:
 * without it, the sub-agent inherits every tool of its session (DV-38).
 */
export function findEditingTools(file: string, content: string): string[] {
  const tools = wrapperSetting(file, content, 'tools');
  if (!tools) return [`${file}: no tools line, so the reviewer gets every tool (DV-38)`];
  return tools
    .split(',')
    .map((tool) => tool.trim())
    .filter((tool) => EDITING_TOOLS.includes(tool))
    .map((tool) => `${file}: remove ${tool} from its tools: a reviewer only reads (DV-38)`);
}

/**
 * Codex ignores `sandbox_mode` in a custom agent file: a sub-agent keeps its parent session's sandbox.
 * The key there would only look like protection (DV-38). Naming it in the instructions is fine.
 */
export function findSandboxKeys(file: string, content: string): string[] {
  const settings = content.replace(/"""[\s\S]*?"""/g, '""');
  return /^\s*["']?sandbox_mode["']?\s*=/m.test(settings)
    ? [
        `${file}: remove sandbox_mode. Codex ignores it in an agent file, so it protects nothing: ` +
          'start the parent session read-only instead (docs/procedures/README.md)',
      ]
    : [];
}

/** A wrapper's first instruction is to read its shared file, named by its exact path. */
export function findPointerProblems(file: string, content: string, shared: string): string[] {
  const [firstLine = ''] = wrapperInstructions(file, content).split('\n');
  return firstLine.startsWith(`Read \`${shared}\` in full and follow it exactly`)
    ? []
    : [`${file}: its first instruction must be "Read \`${shared}\` in full and follow it exactly"`];
}

export function findBudgetProblems(
  file: string,
  content: string,
  budget: Budget = WRAPPER_BUDGET,
): string[] {
  const lines = content.trimEnd().split('\n').length;
  const characters = content.length;
  if (lines <= budget.lines && characters <= budget.characters) return [];
  return [
    `${file}: ${lines} lines and ${characters} characters, over its budget of ` +
      `${budget.lines} and ${budget.characters}. Move what every harness needs to ` +
      budget.sharedPlace,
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

/** The text below a `## ` heading, up to the next one. Empty when the heading is gone. */
export function sectionOf(content: string, heading: string): string {
  const [, ...rest] = `\n${content}`.split(`\n## ${heading}\n`);
  return rest.join('').split('\n## ')[0] ?? '';
}

/**
 * The first line that contains the marker, or nothing. A paragraph, a list item and a table row are
 * each one line in this repository's Markdown, so this is the whole statement.
 */
export function lineWith(content: string, marker: string): string {
  return content.split('\n').find((line) => line.includes(marker)) ?? '';
}

/**
 * The tokens a statement has to keep: file names, commands, rule ids, keys, and the shortest phrase that
 * carries the meaning. This detects that a safeguard was removed, not that its meaning changed: "do not
 * stop" still contains "stop". Reading a change of meaning is the work of the two review passes (DV-38).
 */
export function findMissingWords(place: string, text: string, words: string[]): string[] {
  return words
    .filter((word) => !text.includes(word))
    .map((word) => `${place}: it no longer says "${word}"`);
}

/** The files the harnesses load as instructions, at any depth: never exempt from review (DV-38). */
export const INSTRUCTION_FILES = ['`AGENTS.md`', '`AGENTS.override.md`', '`CLAUDE.md`'];

const joined = (...forms: string[]): RegExp => new RegExp(`\\b(?:${forms.join('|')})\\b`, 'gi');

/** "Codex" and "Claude Code" alone are harnesses, which the docs may name; "codex-mini" is a model. */
const MODEL_NAME = joined(
  'opus|sonnet|haiku|fable',
  'claude[- ]\\d(?:[\\w.-]*\\w)?',
  'gpt[- ]?\\d(?:[\\w.-]*\\w)?|gpt-[\\w.-]*\\w',
  'o[1-9](?:-(?:mini|pro|preview))?',
  'codex-(?:mini|max)(?:-\\w+)*',
  '(?:deepseek|qwen|codestral|devstral|llama|grok|kimi)(?:[\\w.-]*\\w)?',
);

/** Google is not here: it is the product's own AI provider, sign-in and font source. */
const VENDOR_NAME = joined('anthropic|openai|xai|mistral');

/**
 * Statements about the product's own AI feature, which say what providers it can use and used before.
 * A vendor may be named there; a coding model may not. The marker is part of the statement's line.
 */
export const PRODUCT_AI_STATEMENTS: { file: string; marker: string }[] = [
  { file: 'docs/guidelines/ARCHITECTURE.md', marker: '`LLM_PROVIDER` is `ollama`' },
  { file: 'docs/guidelines/SECURITY.md', marker: 'Google Cloud (Vertex AI), the AI provider' },
  { file: 'docs/guidelines/SECURITY.md', marker: '**Not subprocessors:**' },
];

/** Coding models and their vendors. The product's own AI provider (Gemini on Vertex AI) is allowed. */
export function findModelNames(file: string, content: string): string[] {
  return content.split('\n').flatMap((line, index) => {
    const isProductAi = PRODUCT_AI_STATEMENTS.some(
      (statement) => statement.file === file && line.includes(statement.marker),
    );
    return [...line.matchAll(MODEL_NAME), ...(isProductAi ? [] : line.matchAll(VENDOR_NAME))].map(
      ([name]) =>
        `${file}:${index + 1}: names the model or vendor "${name}"; use a task level (DV-40)`,
    );
  });
}
