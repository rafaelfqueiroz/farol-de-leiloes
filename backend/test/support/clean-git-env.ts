import { execFileSync } from 'child_process';

/**
 * The environment without git's repository variables (GIT_DIR, GIT_INDEX_FILE and the like). Git sets
 * them while it runs a hook, and they win over the working folder, so a child process of a test that
 * the pre-push hook runs would answer for the real repository, not for the scratch one (TS-30).
 */
export function cleanGitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  const names = execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' });
  for (const name of names.trim().split('\n')) delete env[name];
  return env;
}
