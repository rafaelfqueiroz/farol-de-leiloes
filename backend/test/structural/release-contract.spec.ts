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
    printf '%s' "\${STUB_MIGRATE_OUT-}"
    [ -n "\${STUB_MIGRATE_SLEEP-}" ] && sleep "$STUB_MIGRATE_SLEEP"
    exit "\${STUB_MIGRATE_RC:-0}" ;;
  *"ps -a -q backend"*) echo container1; exit 0 ;;
  inspect*) echo healthy; exit 0 ;;
esac
exit 0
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

  it('a record that cannot be written exits 2: the contract report must not be lost', () => {
    mkdirSync(recordPath()); // a directory where the record file goes: every append fails
    const run = release(['deploy', FAILED], { STUB_MIGRATE_OUT: contractMarkerLine('0019-x') });
    expect(run.status).toBe(2);
  });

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

describe('deploy/release.sh rollback refuses past a contract release (AR-28, DV-33)', () => {
  it('stops with exit 3, touches nothing and says what to do when the failed release is a contract one', () => {
    writeFileSync(recordPath(), `${FAILED} 0019-spec-007-contract\n`);
    const run = release(['rollback', PREVIOUS, FAILED]);
    expect(run.status).toBe(3);
    expect(run.output).toContain(FAILED);
    expect(run.output).toContain('0019-spec-007-contract');
    expect(run.output).toMatch(/automatic rollback refused/);
    expect(run.output).toMatch(/fix forward or restore the dump/);
    expect(run.calls).toBe('');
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
      /::error::[^\n]*a contract release is pending[^\n]*automatic rollback refused/,
    );
    expect(step).toMatch(/fix forward or restore the dump/);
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
