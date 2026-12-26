// DV-19: the PreToolUse hook of both coding-agent harnesses (.claude/settings.json, .codex/hooks.json).
// It reads the harness's JSON on stdin and asks decide.mjs. Exit code 2 refuses the call, with the
// reason on stderr; 0 lets it through. Input it cannot read is reported with exit code 1.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { decide } from './decide.mjs';

/** The checked-out branch of a folder. Empty when there is none, or the folder is not a repository. */
function branchOf(folder) {
  try {
    const args = ['-C', folder, 'symbolic-ref', '--short', '--quiet', 'HEAD'];
    const stdio = ['ignore', 'pipe', 'ignore'];
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio,
      timeout: 5000,
    }).trim();
  } catch {
    return '';
  }
}

try {
  const call = JSON.parse(readFileSync(0, 'utf8'));
  let input = call.tool_input ?? {};
  // Some tools send their arguments as JSON text.
  if (typeof input === 'string' && input.startsWith('{')) input = JSON.parse(input);
  const isCommand = typeof input === 'string' || Array.isArray(input);
  const command = isCommand ? input : (input.command ?? input.cmd);
  const start = resolve(call.cwd ?? '.', input.workdir ?? input.cwd ?? '.');
  const isRunnable = typeof command === 'string' || Array.isArray(command);
  const decision = decide({
    toolName: String(call.tool_name ?? ''),
    command: isRunnable ? command : '',
    currentBranch: (folder) => branchOf(resolve(start, folder.replace(/^~(?=\/|$)/, homedir()))),
  });
  if (!decision.allow) {
    console.error(`Refused by the agent guard (${decision.rule}): ${decision.reason}`);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(
    `The agent guard could not read this call, so it checked nothing: ${error.message}`,
  );
  process.exitCode = 1;
}
