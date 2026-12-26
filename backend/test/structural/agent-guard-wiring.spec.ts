// DV-19: both coding-agent harnesses ask the one agent guard. The visible rules each of them also has
// (deny rules, prefix rules) cover the plain forms, and the guard refuses those too. A dry run or
// `--help` of such a form, which the guard allows, may still be refused by them.
import { spawnSync } from 'child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decide } from '../../../tools/agent-guard/decide.mjs';
import { cleanGitEnv } from '../support/clean-git-env.js';
import {
  CLAUDE_GUARDED_TOOLS,
  commandsOfBashRule,
  findDatabaseServers,
  findHookProblems,
  GUARD_LAUNCHER,
  guardCommand,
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
    expect(existsSync(join(root, GUARD_LAUNCHER))).toBe(true);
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

  it('deny forms the guard refuses too, with each wildcard empty or one word', () => {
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

  it('have examples the guard agrees with, forbidden and not', () => {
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

// The commands of both harnesses, run as they run them: `sh -c`, with the call on stdin.
describe('the hook command of each harness (DV-19)', () => {
  interface Hooks {
    hooks: { PreToolUse: { hooks: { command: string }[] }[] };
  }
  const commandsOf = (file: string): string[] => [
    ...new Set(
      (JSON.parse(read(file)) as Hooks).hooks.PreToolUse.flatMap(({ hooks }) =>
        hooks.map(({ command }) => command),
      ),
    ),
  ];
  const guardFiles = readdirSync(join(root, 'tools', 'agent-guard'));
  let scratch = '';
  let bin = '';

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'agent-guard-launcher-'));
    // Only what the command needs besides Node.
    bin = join(scratch, 'bin');
    mkdirSync(bin);
    const env = cleanGitEnv();
    for (const program of ['sh', 'git']) {
      const { stdout } = spawnSync('/bin/sh', ['-c', `command -v ${program}`], {
        encoding: 'utf8',
        env,
      });
      writeFileSync(join(bin, program), `#!/bin/sh\nexec '${stdout.trim()}' "$@"\n`, {
        mode: 0o755,
      });
    }
  });
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  /** A project with the guard's files, all but `without`, and with `changed` ones. */
  const project = (without: string[] = [], changed: Record<string, string> = {}): string => {
    const folder = mkdtempSync(join(scratch, 'my project-'));
    const guard = join(folder, 'tools', 'agent-guard');
    mkdirSync(guard, { recursive: true });
    for (const file of guardFiles.filter((name) => !without.includes(name))) {
      copyFileSync(join(root, 'tools', 'agent-guard', file), join(guard, file));
    }
    for (const [file, text] of Object.entries(changed)) writeFileSync(join(guard, file), text);
    copyFileSync(join(root, '.node-version'), join(folder, '.node-version'));
    spawnSync('git', ['init', '--quiet', folder], { env: cleanGitEnv() });
    return folder;
  };
  const call = (command: string): string =>
    JSON.stringify({ tool_name: 'Bash', tool_input: { command } });
  const run = (
    command: string,
    folder: string,
    input = call('npm run check'),
    extra: Record<string, string> = {},
  ) => {
    const { status, stdout, stderr } = spawnSync('/bin/sh', ['-c', command], {
      cwd: folder,
      encoding: 'utf8',
      input,
      env: cleanGitEnv({ CLAUDE_PROJECT_DIR: folder, ...extra }),
    });
    return { status, stdout, stderr };
  };
  const passed = { status: 0, stdout: '', stderr: '' };
  const notARefusal = 'not a refusal of the command itself';
  /** No Node on PATH; `folders` are the only other places to look in. */
  const withoutNode = (folders = ''): Record<string, string> => ({
    PATH: bin,
    AGENT_GUARD_NODE_FOLDERS: folders,
  });

  describe.each([CLAUDE_SETTINGS, CODEX_HOOKS])('%s', (file) => {
    const [command = '', ...others] = commandsOf(file);

    it('is one command', () => {
      expect(others).toEqual([]);
    });

    it('allows a command the guard allows, and refuses one it refuses', () => {
      expect(run(command, root)).toEqual(passed);
      const refused = run(command, root, call('npm run start:dev'));
      expect(refused.status).toBe(2);
      expect(refused.stderr).toContain('DV-18');
      expect(refused.stderr).not.toContain(notARefusal);
    });

    it('allows a call that carries no command', () => {
      const input = JSON.stringify({ tool_name: 'mcp__docs__search', tool_input: { query: 'x' } });
      expect(run(command, root, input)).toEqual(passed);
      expect(run(command, root, '{}')).toEqual(passed);
    });

    it('refuses when the launcher is missing', () => {
      const empty = mkdtempSync(join(scratch, 'empty-'));
      const { status, stderr } = run(command, empty);
      expect(status).toBe(2);
      expect(stderr).toContain('could not start');
      expect(stderr).toContain(notARefusal);
    });

    it('refuses when the script is missing', () => {
      const { status, stderr } = run(command, project(['hook.mjs']));
      expect(status).toBe(2);
      expect(stderr).toContain('could not start');
      expect(stderr).toContain('Restore tools/agent-guard/');
      expect(stderr).toContain(notARefusal);
    });

    it('refuses when Node is nowhere to be found', () => {
      const { status, stderr } = run(command, root, call('npm run check'), withoutNode());
      expect(status).toBe(2);
      expect(stderr).toContain('could not start');
      expect(stderr).toContain('Install Node');
      expect(stderr).toContain(notARefusal);
    });

    it('finds Node in an install folder when it is not on PATH', () => {
      const folders = `${join(scratch, 'nowhere')}:${dirname(process.execPath)}`;
      expect(run(command, root, call('npm run check'), withoutNode(folders))).toEqual(passed);
      expect(run(command, root, call('npm run dev'), withoutNode(folders)).status).toBe(2);
    });

    it.each([
      ['a file of the guard is missing', () => project(['decide.mjs'])],
      ['the script throws', () => project([], { 'decide.mjs': 'export const decide = null;' })],
      ['the script ends with another code', () => project([], { 'hook.mjs': 'process.exit(3);' })],
      ['the script ends without an answer', () => project([], { 'hook.mjs': '' })],
    ])('refuses when %s', (_, makeProject) => {
      const { status, stderr } = run(command, makeProject());
      expect(status).toBe(2);
      expect(stderr).toContain('The agent guard failed');
      expect(stderr).toContain(notARefusal);
    });

    it.each(['', 'not json', 'null'])('refuses input it cannot read (%j)', (input) => {
      const { status, stderr } = run(command, root, input);
      expect(status).toBe(2);
      expect(stderr).toContain('The agent guard failed');
      expect(stderr).toContain(notARefusal);
    });
  });

  it('refuses when no variable or repository names the root', () => {
    const [claude = ''] = commandsOf(CLAUDE_SETTINGS);
    const [codex = ''] = commandsOf(CODEX_HOOKS);
    expect(run(claude, root, call('ls'), { CLAUDE_PROJECT_DIR: '' }).status).toBe(2);
    expect(run(codex, tmpdir(), call('ls')).status).toBe(2);
  });
});

describe('findHookProblems', () => {
  const config = (matcher: string, command = guardCommand('ROOT')): string =>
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
    ['another script', config('.*', 'sh "ROOT/other.sh" || exit 2'), 2],
    ['node without the launcher', config('.*', 'node "ROOT/tools/agent-guard/hook.mjs"'), 2],
    ['a launcher that may be missing', config('.*', `sh "ROOT/${GUARD_LAUNCHER}"`), 2],
    ['no hooks', '{}', 2],
  ])('rejects %s', (_, content, problems) => {
    expect(findHookProblems('x', content, 'ROOT')).toHaveLength(problems);
  });
});

describe('commandsOfBashRule', () => {
  it('fills every wildcard, and ignores the rules of other tools', () => {
    expect(commandsOfBashRule('Bash(git push * --force)')).toEqual([
      'git push --force',
      'git push x --force',
    ]);
    expect(commandsOfBashRule('Bash(git push * --force*)')).toEqual([
      'git push --force',
      'git push x --forcex',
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
