// DV-19: the PreToolUse hook of both coding-agent harnesses (.claude/settings.json, .codex/hooks.json),
// started by hook.sh. It reads the harness's JSON on stdin and asks decide.mjs. "allow" on stdout with
// exit code 0 lets the call through; exit code 2 refuses it, with the reason on stderr. A call it
// cannot read, or an error of its own, is refused too.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from './decide.mjs';

/** What git prints about a folder. Empty when the folder is not in a repository. */
function git(folder, ...args) {
  try {
    return execFileSync('git', ['-C', folder, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    });
  } catch {
    return '';
  }
}

/** The checked-out branch of a folder. Empty when there is none, or the folder is not a repository. */
const branchOf = (folder) => git(folder, 'symbolic-ref', '--short', '--quiet', 'HEAD').trim();

/** The root of the worktree a folder is in. Empty when the folder is not in a repository. */
const repositoryRoot = (folder) => git(folder, 'rev-parse', '--show-toplevel').trim();

/** Every worktree of a repository has the same common folder, and its own env files. */
const commonFolder = (folder) =>
  git(folder, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim();

/** A folder's path from the root of its worktree. Undefined outside this repository. */
function fromRoot(folder) {
  const common = commonFolder(folder);
  const isOurs = common !== '' && common === commonFolder(dirname(fileURLToPath(import.meta.url)));
  return isOurs ? git(folder, 'rev-parse', '--show-prefix').trim() : undefined;
}

try {
  const call = JSON.parse(readFileSync(0, 'utf8'));
  let input = call.tool_input ?? {};
  // Some tools send their arguments as JSON text.
  if (typeof input === 'string' && input.startsWith('{')) input = JSON.parse(input);
  const isCommand = typeof input === 'string' || Array.isArray(input);
  const command = isCommand ? input : (input.command ?? input.cmd);
  const start = resolve(call.cwd ?? '.', input.workdir ?? input.cwd ?? '.');
  const absolute = (folder) => resolve(start, folder.replace(/^~(?=\/|$)/, homedir()));
  const isRunnable = typeof command === 'string' || Array.isArray(command);
  const decision = decide({
    toolName: String(call.tool_name ?? ''),
    command: isRunnable ? command : '',
    currentBranch: (folder) => branchOf(absolute(folder)),
    fromRoot: (folder) => fromRoot(absolute(folder)),
    repositoryRoot: (folder) => repositoryRoot(absolute(folder)),
  });
  if (decision.allow) {
    console.log('allow');
  } else {
    console.error(`Refused by the agent guard (${decision.rule}): ${decision.reason}`);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(
    `The agent guard failed: ${error.message}\n` +
      'This is not a refusal of the command itself: the guard could not read the call or judge it (DV-19). ' +
      'Report this error to the owner.',
  );
  process.exitCode = 2;
}
