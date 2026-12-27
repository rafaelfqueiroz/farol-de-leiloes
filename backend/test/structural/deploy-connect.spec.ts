// #302, DV-33: the deploy job retries only an SSH connection that never opened, with a command
// that changes nothing (`true`). deploy/connect.sh runs here against a stub `ssh` and `curl`.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const root = join(import.meta.dirname, '..', '..', '..');
const CONNECT = join(root, 'deploy', 'connect.sh');
const WORKFLOW = readFileSync(join(root, '.github', 'workflows', 'deploy.yml'), 'utf8');

const HOST = 'srv-secret.example.test';
const ADDRESS = '203.0.113.7';

// Logs its arguments and plays the n-th line of $STUB_DIR/plan: "<exit code>|<stderr>" (the last
// line repeats). OpenSSH ends its stderr lines with \r\n.
const SSH_STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$STUB_DIR/ssh.log"
n=$(wc -l < "$STUB_DIR/ssh.log")
line=$(sed -n "\${n}p" "$STUB_DIR/plan")
[ -n "$line" ] || line=$(tail -n 1 "$STUB_DIR/plan")
[ -n "\${line#*|}" ] && printf '%s\\r\\n' "\${line#*|}" >&2
exit "\${line%%|*}"
`;
const CURL_STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$STUB_DIR/curl.log"
printf '%s' "\${STUB_HTTP:-200}"
[ "\${STUB_HTTP:-200}" != 000 ] || exit 28
`;
const SLEEP_STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$STUB_DIR/sleep.log"
`;

const connectFailure = (reason: string): string =>
  `255|ssh: connect to host ${HOST} port 22: ${reason}`;
const TIMED_OUT = connectFailure('Connection timed out');
const OK = '0|';

describe('deploy/connect.sh', () => {
  let stubDir: string;

  beforeEach(() => {
    stubDir = mkdtempSync(join(tmpdir(), 'connect-'));
    for (const [name, body] of [
      ['ssh', SSH_STUB],
      ['curl', CURL_STUB],
      ['sleep', SLEEP_STUB],
    ] as const) {
      writeFileSync(join(stubDir, name), body);
      chmodSync(join(stubDir, name), 0o755);
    }
  });

  afterEach(() => rmSync(stubDir, { recursive: true, force: true }));

  const connect = (plan: string[], env: Record<string, string> = {}) => {
    writeFileSync(join(stubDir, 'plan'), `${plan.join('\n')}\n`);
    const result = spawnSync('bash', [CONNECT], {
      env: {
        PATH: `${stubDir}:${process.env.PATH ?? ''}`,
        STUB_DIR: stubDir,
        SSH_CONFIG: '/tmp/ssh-config',
        API_URL: 'https://api.example.test',
        ...env,
      },
      encoding: 'utf8',
    });
    const log = join(stubDir, 'ssh.log');
    return {
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
      sleeps: existsSync(join(stubDir, 'sleep.log'))
        ? readFileSync(join(stubDir, 'sleep.log'), 'utf8').trim().split('\n')
        : [],
      attempts: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [],
      curl: existsSync(join(stubDir, 'curl.log'))
        ? readFileSync(join(stubDir, 'curl.log'), 'utf8')
        : '',
    };
  };

  it('connects once, running only `true`', () => {
    const run = connect([OK]);
    expect(run.status).toBe(0);
    expect(run.attempts).toEqual(['-F /tmp/ssh-config farol true']);
    expect(run.curl).toBe('');
  });

  it.each([
    'Connection timed out',
    'Network is unreachable',
    'Connection refused',
    'No route to host',
  ])('retries a connection that never opened: %s', (reason) => {
    const run = connect([connectFailure(reason), OK]);
    expect(run.status).toBe(0);
    expect(run.attempts).toHaveLength(2);
    expect(run.output).toContain(`attempt 1 of 4 over IPv4: ${reason}`);
    expect(run.output).toContain('attempt 2 of 4 over IPv4: connected');
  });

  it('retries a name that did not resolve', () => {
    const run = connect([`255|ssh: Could not resolve hostname ${HOST}: Name or service`, OK]);
    expect(run.status).toBe(0);
    expect(run.attempts).toHaveLength(2);
    expect(run.output).not.toContain(HOST);
  });

  it('gives up after four attempts, with every attempt and the HTTPS result shown', () => {
    const run = connect([TIMED_OUT]);
    expect(run.status).toBe(1);
    expect(run.attempts).toHaveLength(4);
    expect(run.output).toContain('attempt 4 of 4 over IPv4: Connection timed out');
    expect(run.output).toContain('HTTPS (port 443) from this runner over IPv4: 200');
    expect(run.output).toContain('::error::');
    expect(run.curl).toContain('https://api.example.test/api/health');
    expect(run.output).not.toContain(HOST);
  });

  it.each([
    ['a refused key', `255|deploy@${ADDRESS}: Permission denied (publickey).`, 'refused the key'],
    ['an unknown host key', '255|Host key verification failed.', 'host key'],
    ['a cut connection', `255|Connection closed by ${ADDRESS} port 22`, 'not a connection'],
    ['a failing remote command', '1|', 'exit code 1'],
    ['a connect message from another exit code', connectFailure('x').replace('255', '2'), '2'],
  ])('does not retry %s, and prints no host or address', (_name, plan, reason) => {
    const run = connect([plan, OK]);
    expect(run.status).toBe(1);
    expect(run.attempts).toHaveLength(1);
    expect(run.output).toContain(reason);
    expect(run.output).not.toContain(HOST);
    expect(run.output).not.toContain(ADDRESS);
  });

  it('waits 15, 30 and 60 seconds between attempts', () => {
    expect(connect([TIMED_OUT]).sleeps).toEqual(['15', '30', '60']);
  });

  /** What the script adds to the step's outputs. */
  const stepOutputs = (plan: string[]): string => {
    const file = join(stubDir, 'github-output');
    writeFileSync(file, '');
    connect(plan, { GITHUB_OUTPUT: file });
    return readFileSync(file, 'utf8');
  };

  // #321: the only failure a new runner can fix, so the only one the workflow is told about.
  it('tells the workflow when it gave up on a connection that never opened', () => {
    expect(stepOutputs([TIMED_OUT])).toBe('unreachable=true\n');
  });

  it.each([
    ['connected at once', [OK]],
    ['connected on a later attempt', [TIMED_OUT, OK]],
    ['met a refused key', ['255|Permission denied (publickey).']],
    ['met another failure after a timeout', [TIMED_OUT, '255|Host key verification failed.']],
  ])('tells the workflow nothing when it %s', (_name, plan) => {
    expect(stepOutputs(plan)).toBe('');
  });

  it('makes one retry on the same runner when given one delay', () => {
    const run = connect([TIMED_OUT], { CONNECT_DELAYS: '15' });
    expect(run.status).toBe(1);
    expect(run.attempts).toHaveLength(2);
    expect(run.sleeps).toEqual(['15']);
    expect(run.output).toContain('attempt 2 of 2 over IPv4: Connection timed out');
    expect(run.output).toContain('after 2 attempts');
  });

  it('says when HTTPS had no answer either', () => {
    const run = connect([TIMED_OUT], { STUB_HTTP: '000' });
    expect(run.output).toContain('HTTPS (port 443) from this runner over IPv4: no answer');
  });

  it.each([
    ['Connection timed out during banner exchange', 'no SSH banner in time'],
    [
      `kex_exchange_identification: Connection closed by remote host`,
      'closed before the SSH banner',
    ],
  ])('names what happened after the port answered, without retrying: %s', (message, reason) => {
    const run = connect([`255|${message}`, OK]);
    expect(run.status).toBe(1);
    expect(run.attempts).toHaveLength(1);
    expect(run.output).toContain(reason);
  });
});

describe('deploy.yml checks the connection before it changes the server (#302)', () => {
  const step = (name: string): string => {
    const start = WORKFLOW.indexOf(`- name: ${name}`);
    expect(start, name).toBeGreaterThan(-1);
    const next = WORKFLOW.indexOf('\n      - name: ', start + 1);
    return WORKFLOW.slice(start, next === -1 ? undefined : next);
  };

  it('has a connect step before the first step that uses the connection', () => {
    expect(step('Check the SSH connection')).toContain('run: bash deploy/connect.sh');
    expect(WORKFLOW.indexOf('- name: Check the SSH connection')).toBeLessThan(
      WORKFLOW.indexOf('- name: Record the running release'),
    );
  });

  /** Runs the "Deploy" step's script with `deploy/connect.sh` exiting `probe`, and a stub ssh. */
  const runDeploy = (probe: number) => {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-step-'));
    try {
      mkdirSync(join(dir, 'deploy'));
      writeFileSync(join(dir, 'deploy', 'connect.sh'), `exit ${probe}\n`);
      writeFileSync(join(dir, 'deploy', 'release.sh'), '');
      writeFileSync(join(dir, 'ssh'), '#!/usr/bin/env bash\necho "$*" >> ssh.log\n');
      chmodSync(join(dir, 'ssh'), 0o755);
      const run = step('Deploy ${{ github.sha }}').split('        run: |\n')[1] ?? '';
      const script = run
        .split('\n')
        .filter((line) => line === '' || line.startsWith(' '.repeat(10)))
        .join('\n');
      const result = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
        cwd: dir,
        env: {
          PATH: `${dir}:${process.env.PATH ?? ''}`,
          GITHUB_OUTPUT: join(dir, 'output'),
          SSH_CONFIG: 'config',
          RELEASE_SHA: 'a'.repeat(40),
        },
      });
      const read = (name: string): string =>
        existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '';
      return { status: result.status, output: read('output'), ssh: read('ssh.log') };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('does not release, nor roll back, when the connection never opened', () => {
    const run = runDeploy(1);
    expect(run.status).toBe(1);
    expect(run.output).toBe('replaced=false\n');
    expect(run.ssh).toBe('');
  });

  it('releases once when the connection is open', () => {
    const run = runDeploy(0);
    expect(run.status).toBe(0);
    expect(run.ssh).toContain(`bash -s -- deploy ${'a'.repeat(40)}`);
    expect(run.output).toContain('replaced=true');
  });

  it('retries the connection, never the rollback command', () => {
    const rollback = step('Roll back to the previous release');
    expect(rollback.indexOf('bash deploy/connect.sh')).toBeGreaterThan(-1);
    expect(rollback.indexOf('bash deploy/connect.sh')).toBeLessThan(
      rollback.indexOf('bash -s -- rollback'),
    );
    expect(rollback.match(/bash -s -- rollback/g)).toHaveLength(1);
  });

  // the probe takes up to about 4 minutes of whichever step runs it: the bounds make room for it
  it('leaves the deploy, the rollback and the job their time on top of the probe', () => {
    const minutes = (name: string): number =>
      Number(/timeout-minutes: (\d+)/.exec(step(name))?.[1]);
    const bounded = [
      'Check the SSH connection',
      'Record the running release',
      'Deploy ${{ github.sha }}',
      'Health check',
      'Roll back to the previous release',
    ].map(minutes);
    const job = WORKFLOW.slice(WORKFLOW.indexOf('\n  deploy:\n'));
    expect(minutes('Deploy ${{ github.sha }}')).toBeGreaterThanOrEqual(15 + 4);
    expect(minutes('Roll back to the previous release')).toBeGreaterThanOrEqual(25 + 4);
    expect(Number(/timeout-minutes: (\d+)/.exec(job)?.[1])).toBeGreaterThanOrEqual(
      bounded.reduce((total, value) => total + value) + 5,
    );
  });

  it('connects over IPv4 with the pinned host key', () => {
    const setUp = step('Set up SSH');
    expect(setUp).toContain('AddressFamily inet');
    expect(setUp).toContain('StrictHostKeyChecking yes');
    expect(WORKFLOW).not.toMatch(/^[^#\n]*ssh-keyscan/m);
  });
});

describe('shellcheck', () => {
  const shellcheck = spawnSync('shellcheck', ['--version']);
  it.skipIf(shellcheck.status !== 0 && !process.env.CI)('deploy/connect.sh is clean', () => {
    expect(shellcheck.status, 'shellcheck must be installed in CI').toBe(0);
    const result = spawnSync('shellcheck', [CONNECT], { encoding: 'utf8' });
    expect(result.stdout).toBe('');
    expect(result.status).toBe(0);
  });
});
