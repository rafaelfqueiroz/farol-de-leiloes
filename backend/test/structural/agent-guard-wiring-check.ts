// DV-19: what each coding-agent harness's configuration must say so that the agent guard
// (tools/agent-guard/) is asked. Kept pure so the checks themselves are testable.

export const GUARD_HOOK = 'tools/agent-guard/hook.mjs';

/** What the hook has to see in every harness: shell commands, and the tools of MCP servers. */
export const GUARDED_TOOLS = ['Bash', 'mcp__mongodb__find'];
/** Claude Code also runs shell commands in the background, with another tool. */
export const CLAUDE_GUARDED_TOOLS = [...GUARDED_TOOLS, 'Monitor'];

interface HookConfig {
  hooks?: {
    PreToolUse?: { matcher?: string; hooks?: { type?: string; command?: string }[] }[];
  };
}

/** A matcher of plain words is a list of exact names; any other is a regular expression. */
const matches = (matcher: string, tool: string): boolean =>
  /^[\w|]+$/.test(matcher) ? matcher.split('|').includes(tool) : new RegExp(matcher).test(tool);

/** `root` is how the harness writes the repository root in a hook command. */
export function findHookProblems(
  file: string,
  content: string,
  root: string,
  tools = GUARDED_TOOLS,
): string[] {
  const command = `node "${root}/${GUARD_HOOK}"`;
  const entries = (JSON.parse(content) as HookConfig).hooks?.PreToolUse ?? [];
  const guarded = entries.filter(({ hooks = [] }) =>
    hooks.some((hook) => hook.type === 'command' && hook.command === command),
  );
  return tools
    .filter((tool) => !guarded.some(({ matcher = '' }) => matches(matcher, tool)))
    .map((tool) => `${file}: no PreToolUse hook runs ${command} for ${tool} (DV-19)`);
}

/** The commands a `Bash(...)` rule stands for: `*` with nothing in its place, and with a word. */
export function commandsOfBashRule(rule: string): string[] {
  const pattern = /^Bash\((.*)\)$/.exec(rule)?.[1];
  if (pattern === undefined) return [];
  const fill = (text: string): string => pattern.replace('*', text).replace(/ +/g, ' ').trim();
  return [...new Set([fill(''), fill('x')])];
}

export interface CodexRule {
  decision: string;
  justification: string;
  match: string[];
  notMatch: string[];
}

/** The rules of a Codex rules file, as this repository writes them: one key per line. */
export function readCodexRules(content: string): CodexRule[] {
  const strings = (text = ''): string[] =>
    [...text.matchAll(/"([^"]*)"/g)].map(([, value = '']) => value);
  return [...content.matchAll(/^prefix_rule\(\n([\s\S]*?)^\)/gm)].map(([, body = '']) => {
    const list = (key: string): string[] =>
      strings(new RegExp(`^ {4}${key} = (.*)$`, 'm').exec(body)?.[1]);
    return {
      decision: list('decision')[0] ?? '',
      justification: list('justification')[0] ?? '',
      match: list('match'),
      notMatch: list('not_match'),
    };
  });
}

/** MCP servers of a Codex config that are a MongoDB server, or are given a local address. */
export function findDatabaseServers(file: string, toml: string): string[] {
  const settings = toml.replace(/^\s*#.*$/gm, '');
  const tables = settings
    .split(/^(?=\s*\[)/m)
    .filter((table) => /^\s*\[?[^\n]*mcp_servers/.test(table));
  return tables
    .filter((table) => /mongo|localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal/i.test(table))
    .map((table) => `${file}: ${table.trim().split('\n')[0]} connects to a local database (DV-19)`);
}
