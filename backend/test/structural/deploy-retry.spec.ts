// #321, DEVELOPMENT §12: a deploy whose connection check could not open the connection is run again on a new
// runner, a bounded number of times, and never once a step that changes the server has started.
// deploy/retry.sh takes that decision; it runs here against a stub `gh`.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const root = join(import.meta.dirname, '..', '..', '..');
const RETRY_SH = join(root, 'deploy', 'retry.sh');

const SHA = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);
const RUNBOOK = '"The job cannot connect" in docs/runbooks/deploy-and-rollback.md';
const DISPATCH = (retry: number): string =>
  `workflow run deploy.yml --repo owner/repo --ref main -f retry=${retry}`;

// Logs its arguments. `gh api` prints $STUB_MAIN as main's head; either command can be made to fail.
const GH_STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$STUB_DIR/gh.log"
case "$1" in
  api)
    [ -z "\${STUB_API_FAIL:-}" ] || exit 1
    printf '%s\\n' "$STUB_MAIN"
    ;;
  workflow) [ -z "\${STUB_DISPATCH_FAIL:-}" ] || exit 1 ;;
  *) exit 2 ;;
esac
`;

describe('deploy/retry.sh', () => {
  let stubDir: string;

  beforeEach(() => {
    stubDir = mkdtempSync(join(tmpdir(), 'retry-'));
    writeFileSync(join(stubDir, 'gh'), GH_STUB);
    chmodSync(join(stubDir, 'gh'), 0o755);
  });

  afterEach(() => rmSync(stubDir, { recursive: true, force: true }));

  const run = (mode: 'decide' | 'guard', env: Record<string, string> = {}) => {
    const result = spawnSync('bash', [RETRY_SH, mode], {
      env: {
        PATH: `${stubDir}:${process.env.PATH ?? ''}`,
        STUB_DIR: stubDir,
        STUB_MAIN: SHA,
        GITHUB_REPOSITORY: 'owner/repo',
        RELEASE_SHA: SHA,
        ...env,
      },
      encoding: 'utf8',
    });
    const log = join(stubDir, 'gh.log');
    const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
    return {
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
      calls,
      dispatched: calls.filter((call) => call.startsWith('workflow run')),
    };
  };

  /** The check step could not open the connection, so nothing after it ran. */
  const UNREACHABLE = { DEPLOY_RESULT: 'failure', UNREACHABLE: 'true', DEPLOY_STEP: 'skipped' };
  const decide = (env: Record<string, string> = {}) =>
    run('decide', { ...UNREACHABLE, RETRY: '0', ...env });

  it('runs the deploy again on main when the first attempt could not connect', () => {
    const result = decide();
    expect(result.status).toBe(0);
    expect(result.dispatched).toEqual([DISPATCH(1)]);
    expect(result.calls[0]).toBe('api repos/owner/repo/git/ref/heads/main --jq .object.sha');
    expect(result.output).toContain('attempt 2 of 3');
  });

  it('counts an unset retry input, as a push run has, as the first attempt', () => {
    expect(decide({ RETRY: '' }).dispatched).toEqual([DISPATCH(1)]);
  });

  it('runs it a third time, and counts it', () => {
    const result = decide({ RETRY: '1' });
    expect(result.status).toBe(0);
    expect(result.dispatched).toEqual([DISPATCH(2)]);
    expect(result.output).toContain('attempt 3 of 3');
  });

  it.each(['2', '3', '99', '09'])(
    'stops at the limit with an error naming the runbook: retry %s',
    (retry) => {
      const result = decide({ RETRY: retry });
      expect(result.status).toBe(1);
      expect(result.dispatched).toEqual([]);
      expect(result.output).toContain('::error::');
      expect(result.output).toContain('not retried again');
      expect(result.output).toContain(RUNBOOK);
    },
  );

  it.each(['success', 'failure', 'cancelled', ''])(
    'never runs it again once the Deploy step has started: outcome "%s"',
    (outcome) => {
      const result = decide({ DEPLOY_STEP: outcome });
      expect(result.status).toBe(0);
      expect(result.dispatched).toEqual([]);
      expect(result.output).toContain('Not retried');
    },
  );

  it.each(['success', 'cancelled', 'skipped'])(
    'does nothing when the deploy job ended %s',
    (end) => {
      const result = decide({ DEPLOY_RESULT: end });
      expect(result.status).toBe(0);
      expect(result.calls).toEqual([]);
    },
  );

  it.each(['', 'false', 'TRUE'])(
    'does not retry another kind of failure: unreachable "%s"',
    (unreachable) => {
      const result = decide({ UNREACHABLE: unreachable });
      expect(result.status).toBe(0);
      expect(result.calls).toEqual([]);
      expect(result.output).toContain('Not retried');
    },
  );

  it('leaves a newer commit on main to its own run', () => {
    const result = decide({ STUB_MAIN: NEWER });
    expect(result.status).toBe(0);
    expect(result.dispatched).toEqual([]);
    expect(result.output).toContain(`::notice::main has moved to ${NEWER}`);
  });

  it.each([
    ['the request fails', { STUB_API_FAIL: '1' }],
    ['the answer is not a commit SHA', { STUB_MAIN: 'null' }],
  ])("does not retry when main's head cannot be read: %s", (_name, env) => {
    const result = decide(env);
    expect(result.status).toBe(1);
    expect(result.dispatched).toEqual([]);
    expect(result.output).toContain('::error::');
    expect(result.output).toContain(RUNBOOK);
  });

  it('fails loudly when the new run cannot be started', () => {
    const result = decide({ STUB_DISPATCH_FAIL: '1' });
    expect(result.status).toBe(1);
    expect(result.dispatched).toHaveLength(1);
    expect(result.output).toContain('::error::');
    expect(result.output).toContain(RUNBOOK);
  });

  it.each(['-1', 'two', '1; true', '100', ' 1'])('refuses a retry count of "%s"', (retry) => {
    const result = decide({ RETRY: retry });
    expect(result.status).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.output).toContain('::error::');
    expect(result.output).toContain(RUNBOOK);
  });

  describe('guard, in a run the retry started', () => {
    it('lets the deploy go on while main is at its commit', () => {
      const result = run('guard');
      expect(result.status).toBe(0);
      expect(result.dispatched).toEqual([]);
    });

    it('stops a commit that main has moved past', () => {
      const result = run('guard', { STUB_MAIN: NEWER });
      expect(result.status).toBe(1);
      expect(result.output).toContain(`::error::main has moved to ${NEWER}`);
      expect(result.output).toContain('nothing was changed on the server');
      expect(result.output).toContain(RUNBOOK);
    });

    it("stops when main's head cannot be read", () => {
      const result = run('guard', { STUB_API_FAIL: '1' });
      expect(result.status).toBe(1);
      expect(result.output).toContain('::error::');
      expect(result.output).toContain(RUNBOOK);
    });
  });

  it('refuses an unknown mode', () => {
    const result = run('other' as 'guard');
    expect(result.status).not.toBe(0);
    expect(result.calls).toEqual([]);
  });
});

describe('deploy.yml runs an unreachable deploy again (#321)', () => {
  const workflow = readFileSync(join(root, '.github', 'workflows', 'deploy.yml'), 'utf8').replace(
    /^\s*#.*\n/gm,
    '',
  );

  const job = (name: string): string => {
    const start = workflow.indexOf(`\n  ${name}:\n`);
    expect(start, name).toBeGreaterThan(-1);
    const rest = workflow.slice(start + 1);
    const next = rest.search(/\n {2}[a-z_-]+:\n/);
    return next === -1 ? rest : rest.slice(0, next);
  };

  const step = (name: string): string => {
    const start = workflow.indexOf(`- name: ${name}`);
    expect(start, name).toBeGreaterThan(-1);
    const next = workflow.indexOf('\n      - ', start + 1);
    return workflow.slice(start, next === -1 ? undefined : next);
  };

  it('takes the retry count as a dispatch input that a person leaves at 0', () => {
    expect(workflow).toMatch(/workflow_dispatch:\n {4}inputs:\n {6}retry:\n/);
    expect(workflow).toContain("default: '0'");
  });

  it('tells the retry job why the deploy job failed and whether the deploy step started', () => {
    const deploy = job('deploy');
    expect(deploy).toContain('unreachable: ${{ steps.connect.outputs.unreachable }}');
    expect(deploy).toContain('deploy_step: ${{ steps.deploy.outcome }}');
    expect(deploy).toContain('id: deploy\n');
    expect(step('Check the SSH connection')).toContain('id: connect\n');
  });

  it('gives the first check one retry on the same runner, and the later probes all of them', () => {
    expect(step('Check the SSH connection')).toContain("CONNECT_DELAYS: '15'");
    expect(workflow.match(/CONNECT_DELAYS/g)).toHaveLength(1);
  });

  it('runs the retry job only after a deploy that failed because it could not connect', () => {
    const retry = job('retry');
    expect(retry).toContain('needs: deploy\n');
    expect(retry).toContain(
      "if: ${{ !cancelled() && needs.deploy.result == 'failure' && needs.deploy.outputs.unreachable == 'true' }}",
    );
    expect(retry).toContain('run: bash deploy/retry.sh decide');
    expect(retry).toContain('DEPLOY_STEP: ${{ needs.deploy.outputs.deploy_step }}');
    expect(retry).toContain('UNREACHABLE: ${{ needs.deploy.outputs.unreachable }}');
    expect(retry).toContain('RETRY: ${{ inputs.retry }}');
    // without any of these the script starts nothing, and only a real failed deploy would show it
    expect(retry).toContain('GH_TOKEN: ${{ github.token }}');
    expect(retry).toContain('RELEASE_SHA: ${{ github.sha }}');
    expect(retry).toContain('DEPLOY_RESULT: ${{ needs.deploy.result }}');
  });

  it('gives actions: write to the retry job alone, with no environment or secret', () => {
    expect(workflow.match(/actions: write/g)).toHaveLength(1);
    const retry = job('retry');
    expect(retry).toContain('permissions:\n      contents: read\n      actions: write\n');
    expect(retry).not.toContain('environment:');
    expect(retry).not.toContain('secrets.');
    expect(retry).toContain('persist-credentials: false');
  });

  it('starts a new run of main, never a re-run of an old commit', () => {
    expect(workflow).not.toContain('gh run rerun');
    expect(readFileSync(RETRY_SH, 'utf8')).not.toMatch(/^[^#\n]*gh run rerun/m);
  });

  it('checks main is still at its commit before a retried run touches the server', () => {
    const guard = step('This retry still deploys the newest commit');
    expect(guard).toContain("if: ${{ inputs.retry && inputs.retry != '0' }}");
    expect(guard).toContain('run: bash deploy/retry.sh guard');
    expect(guard).toContain('GH_TOKEN: ${{ github.token }}');
    expect(workflow.indexOf('- name: This retry still deploys')).toBeLessThan(
      workflow.indexOf('- name: Check the SSH connection'),
    );
  });

  it('keeps one deploy at a time', () => {
    expect(workflow).toContain('concurrency:\n  group: deploy\n  cancel-in-progress: false\n');
  });
});

describe('shellcheck', () => {
  const shellcheck = spawnSync('shellcheck', ['--version']);
  it.skipIf(shellcheck.status !== 0 && !process.env.CI)('deploy/retry.sh is clean', () => {
    expect(shellcheck.status, 'shellcheck must be installed in CI').toBe(0);
    const result = spawnSync('shellcheck', [RETRY_SH], { encoding: 'utf8' });
    expect(result.stdout).toBe('');
    expect(result.status).toBe(0);
  });
});
