// DV-19: both coding-agent harnesses ask the one agent guard, and the visible rules each of them
// also has (deny rules, prefix rules) never say more than it does.
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { decide } from '../../../tools/agent-guard/decide.mjs';
import {
  CLAUDE_GUARDED_TOOLS,
  commandsOfBashRule,
  findDatabaseServers,
  findHookProblems,
  GUARD_HOOK,
  GUARDED_TOOLS,
  readCodexRules,
} from './agent-guard-wiring-check.js';

const root = join(import.meta.dirname, '..', '..', '..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

const CLAUDE_SETTINGS = '.claude/settings.json';
const CODEX_HOOKS = '.codex/hooks.json';
const CODEX_CONFIG = '.codex/config.toml';
const CLAUDE_ROOT = '${CLAUDE_PROJECT_DIR}';
const CODEX_ROOT = '$(git rev-parse --show-toplevel)';

/** One plain command per thing the guard refuses, with its rule. */
const PLAIN_FORMS: [string, string][] = [
  ['npm run start:dev', 'DV-18'],
  ['npm run dev', 'DV-18'],
  ['git commit --no-verify', 'TS-30'],
  ['gh pr merge --admin', 'DV-27'],
  ['git push origin main', 'DV-27'],
  ['git push --force', 'DV-19'],
  ['mongosh', 'DV-19'],
  ['npm run migrate', 'DV-19'],
  ['npm run grant-admin', 'DV-19'],
  ['npm run plans:upsert', 'DV-19'],
  ['npm run legal:record-validation', 'DV-19'],
  ['cat .env', 'DV-19'],
];

const isAllowed = (command: string): boolean => decide({ toolName: 'Bash', command }).allow;

describe('both harnesses ask the agent guard (DV-19)', () => {
  it('the hook exists where they look for it', () => {
    expect(existsSync(join(root, GUARD_HOOK))).toBe(true);
  });

  it.each([
    [CLAUDE_SETTINGS, CLAUDE_ROOT, CLAUDE_GUARDED_TOOLS],
    [CODEX_HOOKS, CODEX_ROOT, GUARDED_TOOLS],
  ])('%s runs it for shell commands and MCP tools', (file, harnessRoot, tools) => {
    expect(findHookProblems(file, read(file), harnessRoot, tools)).toEqual([]);
  });
});

describe('the permissions of Claude Code (DV-19)', () => {
  const { deny, ask } = (
    JSON.parse(read(CLAUDE_SETTINGS)) as { permissions: { deny: string[]; ask: string[] } }
  ).permissions;
  const denied = deny.flatMap(commandsOfBashRule);

  it('still deny the env files to the file tools', () => {
    const files = ['*.env', '.env*.local', '.env.development', '.env.production', '.env.test'];
    expect(deny).toEqual(
      expect.arrayContaining(files.flatMap((file) => [`Read(${file})`, `Edit(${file})`])),
    );
  });

  it('still ask before a comment, a review or a merge', () => {
    const commands = ['gh issue comment', 'gh pr comment', 'gh pr review', 'gh pr merge'];
    expect(ask).toEqual(expect.arrayContaining(commands.map((command) => `Bash(${command}:*)`)));
  });

  it.each(PLAIN_FORMS)('deny %s', (command) => {
    expect(denied).toContain(command);
  });

  it('deny a MongoDB MCP server', () => {
    expect(deny).toEqual(expect.arrayContaining(['mcp__mongodb-mcp-server', 'mcp__mongodb']));
  });

  it('deny no command the guard allows', () => {
    expect(denied.filter(isAllowed)).toEqual([]);
  });
});

describe('the rules of Codex (DV-19)', () => {
  const content = read('.codex/rules/project.rules');
  const rules = readCodexRules(content);

  it('are all read by this test, and all forbid', () => {
    expect(rules).toHaveLength(content.split('prefix_rule(').length - 1);
    expect(rules.filter(({ decision }) => decision !== 'forbidden')).toEqual([]);
  });

  it.each(PLAIN_FORMS)('forbid %s, and name %s', (command, rule) => {
    const forbidding = rules.filter(({ match }) =>
      match.some((example) => `${example} `.startsWith(`${command} `)),
    );
    expect(forbidding.map(({ justification }) => justification.split(':')[0])).toContain(rule);
  });

  it('forbid no command the guard allows, and allow none it refuses', () => {
    for (const { match, notMatch } of rules) {
      expect(match).not.toEqual([]);
      expect(match.filter(isAllowed)).toEqual([]);
      expect(notMatch).not.toEqual([]);
      expect(notMatch.filter((command) => !isAllowed(command))).toEqual([]);
    }
  });

  it('the shared config starts no server that connects to a local database', () => {
    expect(findDatabaseServers(CODEX_CONFIG, read(CODEX_CONFIG))).toEqual([]);
  });
});

describe('findHookProblems', () => {
  const config = (matcher: string, command = `node "ROOT/${GUARD_HOOK}"`): string =>
    JSON.stringify({ hooks: { PreToolUse: [{ matcher, hooks: [{ type: 'command', command }] }] } });

  it('accepts one entry that matches both kinds of tool', () => {
    expect(findHookProblems('x', config('Bash|mcp__.*'), 'ROOT')).toEqual([]);
  });

  it('rejects a Claude Code entry without Monitor, and accepts one with it', () => {
    const problems = (matcher: string) =>
      findHookProblems('x', config(matcher), 'ROOT', CLAUDE_GUARDED_TOOLS);
    expect(problems('Bash|mcp__.*')).toEqual([expect.stringContaining('Monitor')]);
    expect(problems('Bash|Monitor|mcp__.*')).toEqual([]);
  });

  it.each([
    ['only shell commands', config('Bash'), 1],
    ['a server name without its tools', config('Bash|mcp__mongodb'), 1],
    ['another script', config('.*', 'node "ROOT/other.mjs"'), 2],
    ['no hooks', '{}', 2],
  ])('rejects %s', (_, content, problems) => {
    expect(findHookProblems('x', content, 'ROOT')).toHaveLength(problems);
  });
});

describe('commandsOfBashRule', () => {
  it('fills the wildcard, and ignores the rules of other tools', () => {
    expect(commandsOfBashRule('Bash(git push * --force)')).toEqual([
      'git push --force',
      'git push x --force',
    ]);
    expect(commandsOfBashRule('Bash(mongosh)')).toEqual(['mongosh']);
    expect(commandsOfBashRule('Read(*.env)')).toEqual([]);
  });
});

describe('findDatabaseServers', () => {
  it.each([
    '[mcp_servers.mongodb-local]\ncommand = "npx"\n',
    '[mcp_servers.db]\nargs = ["mongodb-mcp-server"]\n',
    'model = "x"\n[mcp_servers.db.env]\nURL = "http://127.0.0.1:27017"\n',
  ])('finds %j', (toml) => {
    expect(findDatabaseServers('x', toml)).toHaveLength(1);
  });

  it('accepts other servers and settings, and a comment', () => {
    const toml = '# mongodb://localhost\n[mcp_servers.docs]\nurl = "https://example.com"\n[tui]\n';
    expect(findDatabaseServers('x', toml)).toEqual([]);
  });
});
