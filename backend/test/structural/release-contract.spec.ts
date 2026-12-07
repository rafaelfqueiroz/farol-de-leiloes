// AR-28, DV-33, DV-34, #280: the deploy job never rolls back automatically past a contract
// release. deploy/release.sh keeps, next to the release, the ids of the contract migrations its
// migrate step reported (the `FAROL_CONTRACT_APPLIED <id>` line, src/migrations/contract-marker.ts),
// and `rollback` refuses, with exit code 3, when the failed release has such a record. Run here
// against a stub `docker` and a temporary app directory: no server, no container, no database.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CONTRACT_MARKER, contractMarkerLine } from '../../src/migrations/contract-marker.js';

const root = join(import.meta.dirname, '..', '..', '..');
const RELEASE = join(root, 'deploy', 'release.sh');
const WORKFLOW = readFileSync(join(root, '.github', 'workflows', 'deploy.yml'), 'utf8');

const FAILED = 'b'.repeat(40);
const PREVIOUS = 'a'.repeat(40);
const OTHER = 'c'.repeat(40);

// Plays docker: logs every call, answers the migrate service with STUB_MIGRATE_OUT / STUB_MIGRATE_RC
// and reports the backend container healthy.
const DOCKER_STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$STUB_DIR/calls.log"
case "$*" in
  *"run --rm -T migrate"*)
    : > "$STUB_DIR/migrated"
    [ -n "\${STUB_MIGRATE_PRE_SLEEP-}" ] && sleep "$STUB_MIGRATE_PRE_SLEEP"
    printf '%s' "\${STUB_MIGRATE_OUT-}"
    [ -n "\${STUB_MIGRATE_SLEEP-}" ] && sleep "$STUB_MIGRATE_SLEEP"
    exit "\${STUB_MIGRATE_RC:-0}" ;;
  "ps -aq --filter"* | "ps -q --filter"*)
    [ -n "\${STUB_PS_FAIL-}" ] && exit 1
    printf '%s' "\${STUB_MIGRATE_CONTAINER-}"
    # an exited one-off shows only with -a
    case "$*" in "ps -aq"*) printf '%s' "\${STUB_MIGRATE_EXITED-}" ;; esac
    # a container the client left behind once the migrate run happened
    [ -n "\${STUB_MIGRATE_LEFTOVER-}" ] && [ -e "$STUB_DIR/migrated" ] && printf 'left1\n'
    exit 0 ;;
  *"ps -a -q backend"*) echo container1; exit 0 ;;
  inspect*) echo healthy; exit 0 ;;
esac
exit 0
`;

// util-linux `flock` is not on macOS: this shim (perl) plays `flock [-n | -w <seconds>] <fd>` on an
// inherited descriptor, with the same semantics (an exclusive lock on the open file, gone when
// the last process holding the descriptor dies). The server uses the real one.
const FLOCK_SHIM = `#!/usr/bin/env perl
use Fcntl qw(:flock);
my ($nb, $wait, $fd) = (0, undef, undef);
while (@ARGV) { my $x = shift @ARGV; if ($x eq '-n') { $nb = 1 } elsif ($x eq '-w') { $wait = shift @ARGV } else { $fd = $x } }
open(my $fh, '>>&=', $fd) or exit 1;
if ($nb) { exit(flock($fh, LOCK_EX | LOCK_NB) ? 0 : 1) }
my $deadline = time + (defined $wait ? $wait : 1e9);
while (1) {
  exit 0 if flock($fh, LOCK_EX | LOCK_NB);
  exit 1 if time >= $deadline;
  select(undef, undef, undef, 0.1);
}
`;

let work: string;
let app: string;
let stubDir: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'farol-release-'));
  app = join(work, 'farol');
  stubDir = join(work, 'stub');
  mkdirSync(join(app, '.incoming', 'env'), { recursive: true });
  mkdirSync(join(app, '.previous'), { recursive: true });
  mkdirSync(stubDir);
  writeFileSync(join(stubDir, 'docker'), DOCKER_STUB);
  chmodSync(join(stubDir, 'docker'), 0o755);
  writeFileSync(join(stubDir, 'flock'), FLOCK_SHIM);
  chmodSync(join(stubDir, 'flock'), 0o755);
  for (const file of ['compose.production.yml', 'Caddyfile']) {
    writeFileSync(join(app, '.incoming', file), `${file}\n`);
  }
  for (const name of ['caddy', 'frontend', 'backend']) {
    writeFileSync(join(app, '.incoming', 'env', `${name}.env`), `X=1\n`);
  }
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

interface Run {
  status: number | null;
  output: string;
  calls: string;
}

function release(args: string[], env: Record<string, string> = {}): Run {
  // The workflow sends the script on stdin; the arguments follow `--`.
  const result = spawnSync('bash', ['-s', '--', ...args], {
    input: readFileSync(RELEASE),
    encoding: 'utf8',
    env: {
      PATH: `${stubDir}:${process.env.PATH ?? ''}`,
      HOME: work,
      STUB_DIR: stubDir,
      RELEASE_APP_DIR: app,
      ...env,
    },
  });
  const callsPath = join(stubDir, 'calls.log');
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    calls: existsSync(callsPath) ? readFileSync(callsPath, 'utf8') : '',
  };
}

interface Running {
  child: ReturnType<typeof spawn>;
  done: Promise<{ status: number | null; output: string }>;
}

// An asynchronous run, in its own process group (so a test can kill the whole script).
// stdout: 'open' (read), 'closed' (the descriptor is gone) or 'epipe' (a pipe nobody reads: writes
// fail with EPIPE/SIGPIPE, as when the SSH session has dropped).
function start(
  args: string[],
  env: Record<string, string> = {},
  stdout: 'open' | 'closed' | 'epipe' = 'open',
): Running {
  const closeStdout = stdout === 'closed';
  const command =
    stdout === 'epipe'
      ? ['bash', ['-c', 'set -o pipefail; bash -s -- "$@" | true', 'bash', ...args]]
      : ['bash', ['-s', '--', ...args]];
  const child = spawn(command[0] as string, command[1] as string[], {
    detached: true,
    env: {
      PATH: `${stubDir}:${process.env.PATH ?? ''}`,
      HOME: work,
      STUB_DIR: stubDir,
      RELEASE_APP_DIR: app,
      ...env,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '';
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  if (closeStdout) child.stdout?.destroy();
  else child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stdin?.end(readFileSync(RELEASE));
  const done = new Promise<{ status: number | null; output: string }>((resolve) =>
    child.on('close', (status) => resolve({ status, output })),
  );
  return { child, done };
}

const sleepMs = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, ms = 15000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition() && Date.now() < deadline) await sleepMs(50);
}

const killGroup = (running: Running): void => {
  try {
    process.kill(-(running.child.pid as number), 'SIGKILL');
  } catch {
    // already gone
  }
};

const countCalls = (pattern: RegExp): number =>
  (readFileSync(join(stubDir, 'calls.log'), 'utf8').match(pattern) ?? []).length;

const recordPath = (): string => join(app, '.contract-release');
const readRecord = (): string => readFileSync(recordPath(), 'utf8');
const pulled = (run: Run): boolean => /\bpull\b/.test(run.calls);

describe('deploy/release.sh deploy records a contract release (AR-28, DV-33)', () => {
  it('keeps the sha and the migration id when the migrate step reports a contract migration', () => {
    const run = release(['deploy', FAILED], {
      STUB_MIGRATE_OUT: `Applying 0019-x\n${contractMarkerLine('0019-spec-007-contract')}Migrations done\n`,
    });
    expect(run.status).toBe(0);
    expect(readRecord()).toBe(`${FAILED} 0019-spec-007-contract\n${FAILED} known\n`);
  });

  it('writes no record for a release whose migrate step reports nothing', () => {
    const run = release(['deploy', FAILED], { STUB_MIGRATE_OUT: 'Migrations done\n' });
    expect(run.status).toBe(0);
    expect(existsSync(recordPath())).toBe(false);
  });

  it('does not take a log line that merely contains the marker, or a malformed id, for a report', () => {
    const run = release(['deploy', FAILED], {
      STUB_MIGRATE_OUT: `Applying ${CONTRACT_MARKER} 0019-x\n${CONTRACT_MARKER} not-an-id\n${CONTRACT_MARKER} 0019-x extra\n`,
    });
    expect(run.status).toBe(0);
    expect(existsSync(recordPath())).toBe(false);
  });

  it('a migrate step that fails after a contract migration ran exits 2, so the job rolls back and is refused', () => {
    const run = release(['deploy', FAILED], {
      STUB_MIGRATE_OUT: contractMarkerLine('0019-spec-007-contract'),
      STUB_MIGRATE_RC: '1',
    });
    expect(run.status).toBe(2);
    expect(readRecord()).toBe(`${FAILED} 0019-spec-007-contract\n`);
    expect(run.calls).not.toMatch(/\bstop backend\b/);
  });

  it('a migrate step that fails without a contract migration still exits 1: nothing was touched', () => {
    const run = release(['deploy', FAILED], { STUB_MIGRATE_OUT: 'boom\n', STUB_MIGRATE_RC: '1' });
    expect(run.status).toBe(1);
    expect(existsSync(recordPath())).toBe(false);
  });

  it('drops a record once the contract release itself is the last successful release', () => {
    writeFileSync(join(app, '.release'), `${OTHER}\n`);
    writeFileSync(recordPath(), `${OTHER} 0007-old-contract\n`);
    expect(release(['deploy', FAILED]).status).toBe(0);
    expect(existsSync(recordPath())).toBe(false);
  });

  it('keeps a record whose contract release never succeeded, through a fix-forward deploy', () => {
    writeFileSync(join(app, '.release'), `${PREVIOUS}\n`);
    writeFileSync(recordPath(), `${OTHER} 0019-x\n`);
    expect(release(['deploy', FAILED]).status).toBe(0);
    expect(readRecord()).toBe(`${OTHER} 0019-x\n${FAILED} known\n`);
  });

  it('writes the record while the output streams: a deploy killed during the migration still refuses a rollback', async () => {
    const child = spawn('bash', ['-s', '--', 'deploy', FAILED], {
      detached: true,
      env: {
        PATH: `${stubDir}:${process.env.PATH ?? ''}`,
        HOME: work,
        STUB_DIR: stubDir,
        RELEASE_APP_DIR: app,
        STUB_MIGRATE_OUT: contractMarkerLine('0019-x'),
        STUB_MIGRATE_SLEEP: '30',
      },
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    child.stdin.end(readFileSync(RELEASE));
    const deadline = Date.now() + 15000;
    while (!existsSync(recordPath()) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // SIGKILL to the whole group: a dropped SSH session or a step timeout, mid-migration.
    process.kill(-(child.pid as number), 'SIGKILL');
    expect(readRecord()).toBe(`${FAILED} 0019-x\n`);
    rmSync(join(stubDir, 'calls.log'), { force: true });
    const run = release(['rollback', PREVIOUS, FAILED]);
    expect(run.status).toBe(3);
    expect(run.calls).not.toMatch(/\bpull\b/);
  }, 30000);

  it('a record that cannot be written exits 4 and keeps migrating; the rollback is then refused too', () => {
    mkdirSync(recordPath()); // a directory where the record file goes: every append fails
    const run = release(['deploy', FAILED], {
      STUB_MIGRATE_OUT: `${contractMarkerLine('0019-x')}after the marker\n`,
    });
    expect(run.status).toBe(4);
    expect(run.output).toContain('after the marker'); // the loop kept reading and echoing
    rmSync(join(app, '.migrating')); // so the refusal below is the unreadable record's alone
    rmSync(join(stubDir, 'calls.log'), { force: true });
    const rollback = release(['rollback', PREVIOUS, FAILED]);
    expect(rollback.status).toBe(3);
    expect(rollback.calls).not.toMatch(/\bpull\b/);
  });

  it('records every marker when stdout is a broken pipe before any output, and exits 0', async () => {
    const running = start(
      ['deploy', FAILED],
      {
        STUB_MIGRATE_PRE_SLEEP: '1',
        STUB_MIGRATE_OUT: `${contractMarkerLine('0019-x')}${contractMarkerLine('0020-y')}`,
      },
      'epipe',
    );
    const result = await running.done;
    expect(result.status).toBe(0);
    expect(readRecord()).toBe(`${FAILED} 0019-x\n${FAILED} 0020-y\n${FAILED} known\n`);
  }, 30000);

  it('records the marker before echoing it: stdout closed (a dropped SSH session) loses nothing', async () => {
    const running = start(
      ['deploy', FAILED],
      { STUB_MIGRATE_PRE_SLEEP: '1', STUB_MIGRATE_OUT: contractMarkerLine('0019-x') },
      'closed',
    );
    await running.done;
    expect(readRecord()).toBe(`${FAILED} 0019-x\n${FAILED} known\n`);
  }, 30000);

  it('a second deploy refuses to start while one is running (exit 1)', async () => {
    const first = start(['deploy', FAILED], { STUB_MIGRATE_SLEEP: '4' });
    await until(
      () => existsSync(join(stubDir, 'calls.log')) && countCalls(/run --rm -T migrate/g) > 0,
    );
    const second = release(['deploy', OTHER]);
    expect(second.status).toBe(1);
    expect(second.output).toMatch(/another release operation is running/i);
    killGroup(first);
    await first.done;
  }, 30000);

  it('rollback waits for a running deploy, then refuses (3) when it recorded a contract migration', async () => {
    const deploy = start(['deploy', FAILED], {
      STUB_MIGRATE_PRE_SLEEP: '3',
      STUB_MIGRATE_OUT: contractMarkerLine('0019-x'),
    });
    await until(
      () => existsSync(join(stubDir, 'calls.log')) && countCalls(/run --rm -T migrate/g) > 0,
    );
    const rollback = start(['rollback', PREVIOUS, FAILED]);
    const result = await rollback.done;
    await deploy.done;
    expect(result.status).toBe(3);
    expect(result.output).toMatch(/automatic rollback refused/);
    expect(countCalls(/\bpull\b/g)).toBe(1); // the deploy's own
    expect(countCalls(/\bstop backend\b/g)).toBe(1);
  }, 30000);

  it('rollback waits for a running deploy, then rolls back when it recorded nothing', async () => {
    // the deploy fails before replacing anything, after the lock was taken
    const deploy = start(['deploy', FAILED], {
      STUB_MIGRATE_PRE_SLEEP: '2',
      STUB_MIGRATE_OUT: 'boom\n',
      STUB_MIGRATE_RC: '1',
    });
    await until(
      () => existsSync(join(stubDir, 'calls.log')) && countCalls(/run --rm -T migrate/g) > 0,
    );
    const rollback = start(['rollback', PREVIOUS, FAILED]);
    const [d, r] = await Promise.all([deploy.done, rollback.done]);
    expect(d.status).toBe(1);
    expect(r.status).toBe(0);
  }, 30000);

  it('rollback refuses (3) when the lock is still held after its wait bound', async () => {
    const deploy = start(['deploy', FAILED], { STUB_MIGRATE_SLEEP: '30' });
    await until(
      () => existsSync(join(stubDir, 'calls.log')) && countCalls(/run --rm -T migrate/g) > 0,
    );
    const rollback = start(['rollback', PREVIOUS, FAILED], { RELEASE_LOCK_WAIT_SECONDS: '1' });
    const result = await rollback.done;
    killGroup(deploy);
    await deploy.done;
    expect(result.status).toBe(3);
    expect(result.output).toMatch(/a deploy is still running/i);
    expect(countCalls(/\bstop backend\b/g)).toBe(0);
  }, 30000);

  it('leaves no capture file behind in the app directory', () => {
    release(['deploy', FAILED], { STUB_MIGRATE_OUT: 'Migrations done\n' });
    expect(
      readdirSync(join(app, '.incoming')).filter((name) => name.startsWith('migrate')),
    ).toEqual([]);
  });

  it('deploying the same sha again keeps its record: the migration is applied, so it reports nothing', () => {
    writeFileSync(join(app, '.release'), `${PREVIOUS}\n`);
    writeFileSync(recordPath(), `${FAILED} 0019-spec-007-contract\n`);
    expect(release(['deploy', FAILED]).status).toBe(0);
    expect(readRecord()).toBe(`${FAILED} 0019-spec-007-contract\n${FAILED} known\n`);
  });
});

const sentinelPath = (): string => join(app, '.migrating');

describe('deploy/release.sh and the migrate run (AR-28)', () => {
  it('rollback refuses (3, nothing touched) while a migrate container exists, even with no record', () => {
    const run = release(['rollback', PREVIOUS, FAILED], { STUB_MIGRATE_CONTAINER: 'abc123\n' });
    expect(run.status).toBe(3);
    expect(run.output).toMatch(/migrate container/i);
    expect(run.calls).not.toMatch(/\bstop backend\b/);
    expect(run.calls).not.toMatch(/\bpull\b/);
  });

  it('rollback refuses (3) when docker cannot say whether a migrate container exists', () => {
    const run = release(['rollback', PREVIOUS, FAILED], { STUB_PS_FAIL: '1' });
    expect(run.status).toBe(3);
    expect(run.calls).not.toMatch(/\bstop backend\b/);
  });

  it('deploy refuses to start (1) while a migrate container exists, and runs nothing', () => {
    const run = release(['deploy', FAILED], { STUB_MIGRATE_CONTAINER: 'abc123\n' });
    expect(run.status).toBe(1);
    expect(run.output).toMatch(/migrate container/i);
    expect(run.calls).not.toMatch(/run --rm -T migrate/);
    expect(run.calls).not.toMatch(/\bpull\b/);
  });

  it('keeps a sentinel with the sha during the migration, and a deploy killed there leaves it, so a rollback is refused', async () => {
    const running = start(['deploy', FAILED], { STUB_MIGRATE_SLEEP: '30' });
    await until(
      () => existsSync(join(stubDir, 'calls.log')) && countCalls(/run --rm -T migrate/g) > 0,
    );
    expect(readFileSync(sentinelPath(), 'utf8')).toBe(`${FAILED}\n`);
    killGroup(running);
    await running.done;
    rmSync(join(stubDir, 'calls.log'), { force: true });
    const run = release(['rollback', PREVIOUS, FAILED]);
    expect(run.status).toBe(3);
    expect(run.output).toMatch(/\.migrating/);
    expect(run.calls).not.toMatch(/\bpull\b/);
  }, 30000);

  it('removes the sentinel when the migration ended and its report was kept (success or failure)', () => {
    expect(release(['deploy', FAILED]).status).toBe(0);
    expect(existsSync(sentinelPath())).toBe(false);
    writeFileSync(join(app, '.release'), `${PREVIOUS}\n`);
    const failing = release(['deploy', FAILED], {
      STUB_MIGRATE_OUT: 'boom\n',
      STUB_MIGRATE_RC: '1',
    });
    expect(failing.status).toBe(1);
    expect(existsSync(sentinelPath())).toBe(false);
  });

  it('keeps the sentinel when the record was lost (exit 4)', () => {
    mkdirSync(recordPath());
    expect(
      release(['deploy', FAILED], { STUB_MIGRATE_OUT: contractMarkerLine('0019-x') }).status,
    ).toBe(4);
    expect(readFileSync(sentinelPath(), 'utf8')).toBe(`${FAILED}\n`);
  });

  it('an exited migrate container (left by a killed client) refuses a deploy and a rollback', () => {
    expect(release(['deploy', FAILED], { STUB_MIGRATE_EXITED: 'dead1\n' }).status).toBe(1);
    expect(release(['rollback', PREVIOUS, FAILED], { STUB_MIGRATE_EXITED: 'dead1\n' }).status).toBe(
      3,
    );
  });

  it('keeps the sentinel when the migrate client died and a container remains, and refuses the rollback', () => {
    const run = release(['deploy', FAILED], {
      STUB_MIGRATE_RC: '137',
      STUB_MIGRATE_OUT: 'partial\n',
      STUB_MIGRATE_LEFTOVER: '1',
    });
    expect(run.status).toBe(1);
    expect(readFileSync(sentinelPath(), 'utf8')).toBe(`${FAILED}\n`);
    expect(release(['rollback', PREVIOUS, FAILED]).status).toBe(3);
  });

  it('keeps the sentinel when the run ended normally but a migrate container is still there', () => {
    const run = release(['deploy', FAILED], {
      STUB_MIGRATE_RC: '1',
      STUB_MIGRATE_OUT: 'boom\n',
      STUB_MIGRATE_LEFTOVER: '1',
    });
    expect(run.status).toBe(1);
    expect(existsSync(sentinelPath())).toBe(true);
  });

  it('keeps the sentinel when the migrate client was killed even if no container is left', () => {
    release(['deploy', FAILED], { STUB_MIGRATE_RC: '137' });
    expect(existsSync(sentinelPath())).toBe(true);
  });

  it('a later clean deploy clears a leftover sentinel', () => {
    writeFileSync(sentinelPath(), `${OTHER}\n`);
    expect(release(['deploy', FAILED]).status).toBe(0);
    expect(existsSync(sentinelPath())).toBe(false);
  });

  it.skipIf(process.getuid?.() === 0)(
    'a sentinel that cannot be created stops the deploy (1) before the migration runs',
    () => {
      for (const file of ['compose.production.yml', 'Caddyfile'])
        writeFileSync(join(app, file), 'x\n');
      mkdirSync(join(app, 'env'));
      writeFileSync(join(app, '.lock'), '');
      chmodSync(app, 0o500); // no new file can be created in the app directory
      try {
        const run = release(['deploy', FAILED]);
        expect(run.status).toBe(1);
        expect(run.output).toMatch(/\.migrating/);
        expect(run.calls).not.toMatch(/run --rm -T migrate/);
      } finally {
        chmodSync(app, 0o700);
      }
    },
  );

  it('says flock is missing in its own words, not as a busy lock', () => {
    const run = release(['deploy', FAILED], { RELEASE_FLOCK: 'no-such-flock' });
    expect(run.status).toBe(1);
    expect(run.output).toMatch(/flock .*is required/);
    expect(run.output).not.toMatch(/another release operation/i);
  });

  it('rollback does not claim a deploy is running when the lock cannot be opened', () => {
    mkdirSync(join(app, '.lock'));
    const opened = release(['rollback', PREVIOUS, FAILED]);
    expect(opened.status).toBe(3);
    expect(opened.output).toMatch(/cannot open/i);
    expect(opened.output).not.toMatch(/still running/i);
  });

  it('prepare does not empty .incoming while a release operation holds the lock', async () => {
    const running = start(['deploy', FAILED], { STUB_MIGRATE_SLEEP: '30' });
    await until(
      () => existsSync(join(stubDir, 'calls.log')) && countCalls(/run --rm -T migrate/g) > 0,
    );
    writeFileSync(join(app, '.incoming', 'keep'), 'x');
    const run = release(['prepare']);
    killGroup(running);
    await running.done;
    expect(run.status).toBe(1);
    expect(run.output).toMatch(/another release operation is running/i);
    expect(existsSync(join(app, '.incoming', 'keep'))).toBe(true);
  }, 30000);

  it('says so when the lock file cannot be opened', () => {
    mkdirSync(join(app, '.lock')); // a directory where the lock file goes
    const run = release(['deploy', FAILED]);
    expect(run.status).toBe(1);
    expect(run.output).toMatch(/cannot open .*\.lock/i);
    expect(run.calls).toBe('');
  });
});

describe('deploy/release.sh rollback refuses past a contract release (AR-28, DV-33)', () => {
  it('stops with exit 3, touches nothing and says what to do when the failed release is a contract one', () => {
    writeFileSync(recordPath(), `${FAILED} 0019-spec-007-contract\n`);
    const run = release(['rollback', PREVIOUS, FAILED]);
    expect(run.status).toBe(3);
    expect(run.output).toContain(FAILED);
    expect(run.output).toContain('0019-spec-007-contract');
    expect(run.output).toMatch(/automatic rollback refused/);
    expect(run.output).toMatch(/fix forward or restore the dump/);
    expect(run.calls).not.toMatch(/\b(pull|stop|up)\b/);
  });

  it('names the failed release and the pending contract release and ids', () => {
    writeFileSync(recordPath(), `${OTHER} 0019-x\n${OTHER} known\n`);
    const run = release(['rollback', PREVIOUS, FAILED]);
    expect(run.status).toBe(3);
    expect(run.output).toContain(`Release ${FAILED} failed`);
    expect(run.output).toContain(OTHER);
    expect(run.output).toContain('0019-x');
    expect(run.output).toContain(PREVIOUS);
  });

  it('lists every contract migration the release applied', () => {
    writeFileSync(recordPath(), `${FAILED} 0019-a\n${FAILED} 0020-b\n`);
    const run = release(['rollback', PREVIOUS, FAILED]);
    expect(run.status).toBe(3);
    expect(run.output).toContain('0019-a');
    expect(run.output).toContain('0020-b');
  });

  it('rolls back as before when there is no record', () => {
    const run = release(['rollback', PREVIOUS, FAILED]);
    expect(run.status).toBe(0);
    expect(pulled(run)).toBe(true);
  });

  it('refuses a rollback to a release older than the contract after a fix-forward release failed', () => {
    writeFileSync(join(app, '.release'), `${PREVIOUS}\n`);
    writeFileSync(recordPath(), `${OTHER} 0019-x\n`);
    expect(release(['deploy', FAILED]).status).toBe(0);
    rmSync(join(stubDir, 'calls.log'));
    const run = release(['rollback', PREVIOUS, FAILED]);
    expect(run.status).toBe(3);
    expect(run.calls).not.toMatch(/\bpull\b/);
  });

  it('a fix-forward release that succeeds becomes a valid rollback base, and the next deploy drops the record', () => {
    writeFileSync(join(app, '.release'), `${PREVIOUS}\n`);
    writeFileSync(recordPath(), `${OTHER} 0019-x\n`);
    const Y = 'd'.repeat(40);
    const Z = 'e'.repeat(40);
    expect(release(['deploy', Y]).status).toBe(0);
    expect(readRecord()).toContain(`${Y} known\n`);
    expect(readFileSync(join(app, '.release'), 'utf8').trim()).toBe(Y);
    for (const name of ['caddy', 'frontend', 'backend']) {
      writeFileSync(join(app, '.incoming', 'env', `${name}.env`), 'X=1\n');
    }
    expect(release(['deploy', Z], { STUB_MIGRATE_OUT: '' }).status).toBe(0);
    expect(existsSync(recordPath())).toBe(false);
    const run = release(['rollback', Y, Z]);
    expect(run.status).toBe(0);
    expect(pulled(run)).toBe(true);
  });

  it('rolls back to a known release while the record is still there', () => {
    writeFileSync(recordPath(), `${OTHER} 0019-x\n${PREVIOUS} known\n`);
    expect(release(['rollback', PREVIOUS, FAILED]).status).toBe(0);
  });

  it('refuses when the contract release and the fix-forward release both failed (no success)', () => {
    writeFileSync(join(app, '.release'), `${PREVIOUS}\n`);
    writeFileSync(recordPath(), `${OTHER} 0019-x\n`);
    expect(
      release(['deploy', FAILED], { STUB_MIGRATE_OUT: 'boom\n', STUB_MIGRATE_RC: '1' }).status,
    ).toBe(1);
    expect(release(['rollback', PREVIOUS, FAILED]).status).toBe(3);
  });

  it('rolls back to the contract release itself: it knows the contract', () => {
    writeFileSync(recordPath(), `${PREVIOUS} 0019-x\n`);
    const run = release(['rollback', PREVIOUS, FAILED]);
    expect(run.status).toBe(0);
    expect(pulled(run)).toBe(true);
  });

  it('rollback X X with a record for X rolls back', () => {
    writeFileSync(recordPath(), `${FAILED} 0019-x\n`);
    const run = release(['rollback', FAILED, FAILED]);
    expect(run.status).toBe(0);
    expect(pulled(run)).toBe(true);
  });

  it('needs both the previous and the failed sha', () => {
    const run = release(['rollback', PREVIOUS]);
    expect(run.status).toBe(1);
    expect(run.output).toMatch(/Usage: release.sh rollback/);
    expect(run.calls).toBe('');
  });
});

describe('the deploy job consults the record (AR-28, DV-33)', () => {
  const step = WORKFLOW.slice(WORKFLOW.indexOf('- name: Roll back to the previous release'));

  it('passes the failed sha to release.sh rollback and fails loudly on exit code 3', () => {
    expect(step).toMatch(/rollback "\$PREVIOUS_SHA" "\$RELEASE_SHA"/);
    expect(step).toMatch(/-eq 3/);
    expect(step).toMatch(
      /::error::[^\n]*automatic rollback refused: see the reason above; fix forward or restore the dump/,
    );
    expect(step).toMatch(/fix forward or restore the dump/);
  });

  it('maps the deploy step exit code 4 (record lost) to no rollback, and allows the lock wait', () => {
    expect(WORKFLOW).toMatch(/echo "rc=\$rc" >>"\$GITHUB_OUTPUT"/);
    expect(step).toMatch(/DEPLOY_RC/);
    expect(step).toMatch(/"\$DEPLOY_RC" -eq 4/);
    // the wait bound of release.sh (600 s) plus the rollback itself fits the step's timeout
    expect(Number(/timeout-minutes: (\d+)/.exec(step)?.[1])).toBeGreaterThanOrEqual(25);
  });

  it('does not health-check or claim a rollback after a refusal', () => {
    const refusal = step.indexOf('-eq 3');
    const check = step.indexOf('check-health.sh');
    const exitInRefusal = step.indexOf('exit 1', refusal);
    expect(refusal).toBeGreaterThan(-1);
    expect(exitInRefusal).toBeGreaterThan(refusal);
    expect(exitInRefusal).toBeLessThan(check);
  });
});

describe('the migrate step and release.sh agree on the marker (AR-28)', () => {
  it('release.sh greps for the exact marker word of the runner', () => {
    expect(readFileSync(RELEASE, 'utf8')).toContain(`${CONTRACT_MARKER} `);
  });
});

describe('shellcheck', () => {
  const shellcheck = spawnSync('shellcheck', ['--version']);
  it.skipIf(shellcheck.status !== 0 && !process.env.CI)('deploy/release.sh is clean', () => {
    expect(shellcheck.status, 'shellcheck must be installed in CI').toBe(0);
    const result = spawnSync('shellcheck', [RELEASE], { encoding: 'utf8' });
    expect(result.stdout).toBe('');
    expect(result.status).toBe(0);
  });
});
