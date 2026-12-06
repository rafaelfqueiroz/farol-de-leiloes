// #114 (BL-001), SC-15, SC-16: deploy/backup-dump.sh and deploy/restore-check.sh handle a copy of the
// production database, so their guarantees are checked here without any database, bucket or
// container: a stub `docker` first in PATH records every call (arguments, stdin, the environment
// names it was given) and plays the tools' part. What is asserted: no secret on a command line or
// in the output, a failed dump leaves no good-looking object, the restore refuses production, a
// database in the URI and a target that is not empty, and shellcheck stays clean.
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

const root = join(import.meta.dirname, '..', '..', '..');
const DUMP = join(root, 'deploy', 'backup-dump.sh');
const RESTORE = join(root, 'deploy', 'restore-check.sh');

const PROD_PASSWORD = 'prodPassw0rdSECRET';
const PROD_URI = `mongodb+srv://farol:${PROD_PASSWORD}@cluster0.ab1cd.mongodb.net/farol?retryWrites=true`;
const DRILL_PASSWORD = 'drillPassw0rdSECRET';
const DRILL_URI = `mongodb+srv://drill:${DRILL_PASSWORD}@drillcluster.zz9yx.mongodb.net/?retryWrites=true`;
const R2_KEY_ID = 'r2keyid0123456789abcdef';
const R2_SECRET = 'r2secretSECRET0123456789abcdef0123456789';
const ACCOUNT_ID = '0123456789abcdef0123456789abcdef';
const SECRETS = [PROD_PASSWORD, DRILL_PASSWORD, R2_KEY_ID, R2_SECRET];

// The stub (test/fixtures/fake-docker.sh) plays docker, mongodump, rclone, mongorestore and mongosh.
// STUB_* variables steer it.
const STUB = readFileSync(join(root, 'backend', 'test', 'fixtures', 'fake-docker.sh'), 'utf8');

let work: string;
let stubDir: string;
let tmpScratch: string;
let envFile: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'farol-scripts-'));
  stubDir = join(work, 'stub');
  tmpScratch = join(work, 'tmp');
  mkdirSync(stubDir);
  mkdirSync(tmpScratch);
  writeFileSync(join(stubDir, 'docker'), STUB);
  chmodSync(join(stubDir, 'docker'), 0o755);
  envFile = join(work, 'backend.env');
  writeFileSync(envFile, `NODE_ENV='production'\nMONGODB_URI='${PROD_URI}'\nJWT_SECRET='x'\n`);
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

interface Run {
  status: number | null;
  output: string;
  calls: string;
  verbs: string[];
}

function runEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: `${stubDir}:${process.env.PATH ?? ''}`,
    HOME: work,
    TMPDIR: tmpScratch,
    STUB_DIR: stubDir,
    BACKEND_ENV_FILE: envFile,
    R2_BACKUP_BUCKET: 'farol-backups',
    R2_BACKUP_ACCOUNT_ID: ACCOUNT_ID,
    R2_BACKUP_ACCESS_KEY_ID: R2_KEY_ID,
    R2_BACKUP_SECRET_ACCESS_KEY: R2_SECRET,
    ...extra,
  };
}

function run(
  script: string,
  options: { args?: string[]; env?: Record<string, string>; bash?: string[] } = {},
): Run {
  const result = spawnSync('bash', [...(options.bash ?? []), script, ...(options.args ?? [])], {
    encoding: 'utf8',
    env: runEnv(options.env),
  });
  const read = (name: string): string => {
    const path = join(stubDir, name);
    return existsSync(path) ? readFileSync(path, 'utf8') : '';
  };
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    calls: read('calls.log'),
    verbs: read('verbs.log').split('\n').filter(Boolean),
  };
}

function expectNoSecrets(text: string): void {
  for (const secret of SECRETS) expect(text).not.toContain(secret);
}

const leftovers = (): string[] => readdirSync(tmpScratch);

describe('deploy/backup-dump.sh (#114, SC-15, SC-16)', () => {
  it('streams the dump to R2 as .partial, then renames it, with no secret on any command line', () => {
    const result = run(DUMP, { env: { DUMP_LABEL: 'pre-0012' } });
    expect(result.status).toBe(0);
    expect(result.verbs).toEqual(['rclone:rcat', 'rclone:size', 'rclone:rcat', 'rclone:moveto']);
    expect(result.calls).toMatch(
      /--entrypoint mongodump .*--config=\/dev\/stdin .*--gzip --archive/,
    );
    expect(result.calls).toMatch(
      /r2:farol-backups\/mongodb\/farol-prod-\d{8}T\d{6}Z-pre-0012\.archive\.partial/,
    );
    expect(result.calls).toMatch(
      /moveto r2:farol-backups\/mongodb\/farol-prod-\S+\.archive\.partial r2:farol-backups\/mongodb\/farol-prod-\S+-pre-0012\.archive\s/,
    );
    expectNoSecrets(result.calls);
    expectNoSecrets(result.output);
    expect(result.output).toMatch(
      /key=mongodb\/farol-prod-\d{8}T\d{6}Z-pre-0012\.archive bytes=4096 collections=2 documents=5/,
    );
    // The URI reaches mongodump on stdin only, as a config file.
    const stdins = readdirSync(stubDir)
      .filter((name) => name.startsWith('stdin.'))
      .map((name) => readFileSync(join(stubDir, name), 'latin1'));
    expect(stdins).toContain(`uri: "${PROD_URI}"\n`);
    // The manifest holds collection names and counts, nothing else.
    expect(stdins).toContain('farol.users\t3\nfarol.jobexecutions\t2\n');
    expect(leftovers()).toEqual([]);
  });

  it('does not write the dump to a local file', () => {
    const result = run(DUMP);
    expect(result.status).toBe(0);
    expect(result.calls).not.toMatch(/ -v |--volume|--mount|--tmpfs/);
    expect(leftovers()).toEqual([]);
  });

  it('a dry run checks the configuration and runs no container', () => {
    const result = run(DUMP, { env: { DRY_RUN: '1' } });
    expect(result.status).toBe(0);
    expect(result.calls).toBe('');
    expect(result.output).toContain("bucket 'farol-backups'");
    expectNoSecrets(result.output);
  });

  it('a failing mongodump deletes the partial, never renames it, and masks the URI in what it shows', () => {
    const result = run(DUMP, { env: { STUB_FAIL: 'mongodump' } });
    expect(result.status).not.toBe(0);
    expect(result.verbs).toContain('rclone:deletefile');
    expect(result.verbs).not.toContain('rclone:moveto');
    expect(result.output).toContain('<redacted>');
    expect(result.output).toContain('no backup was made');
    expectNoSecrets(result.output);
    expect(leftovers()).toEqual([]);
  });

  it('a failing upload deletes the partial and masks the R2 secret', () => {
    const result = run(DUMP, { env: { STUB_FAIL: 'rcat' } });
    expect(result.status).not.toBe(0);
    expect(result.verbs).toContain('rclone:deletefile');
    expect(result.verbs).not.toContain('rclone:moveto');
    expectNoSecrets(result.output);
  });

  it('a mongodump that failed before anything was uploaded does not try to delete a missing partial', () => {
    const result = run(DUMP, { env: { STUB_FAIL: 'mongodump', STUB_ABSENT: 'partial' } });
    expect(result.status).not.toBe(0);
    expect(result.verbs).not.toContain('rclone:deletefile');
    expect(result.output).not.toContain('could not delete');
  });

  it('a rename whose delete half failed keeps the archive and its counts, and removes only the partial', () => {
    const result = run(DUMP, { env: { STUB_FAIL: 'moveto' } });
    expect(result.status).toBe(0);
    expect(result.verbs.filter((verb) => verb === 'rclone:deletefile')).toHaveLength(1);
    expect(result.calls).toMatch(/deletefile r2:farol-backups\/mongodb\/\S+\.archive\.partial\s/);
    expect(result.calls).not.toMatch(/deletefile \S+\.counts/);
    expect(result.output).toContain('key=mongodb/farol-prod-');
  });

  it('a rename that did not leave the final archive fails and removes the partial and the counts', () => {
    const result = run(DUMP, { env: { STUB_FAIL: 'moveto', STUB_ABSENT: 'final' } });
    expect(result.status).not.toBe(0);
    expect(result.calls).toMatch(/deletefile \S+\.archive\.partial\s/);
    expect(result.calls).toMatch(/deletefile \S+\.archive\.counts\s/);
  });

  it('an interrupt while the dump runs removes the partial and exits 143', async () => {
    const child = spawn('bash', [DUMP], {
      detached: true,
      env: runEnv({ STUB_FAIL: 'hang' }),
      stdio: 'ignore',
    });
    const exited = new Promise<number | null>((resolve) =>
      child.on('exit', (code) => resolve(code)),
    );
    for (let waited = 0; !existsSync(join(stubDir, 'hanging')) && waited < 100; waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(existsSync(join(stubDir, 'hanging'))).toBe(true);
    // Ctrl-C and a stop signal reach the whole process group, the tools included.
    process.kill(-(child.pid as number), 'SIGTERM');
    expect(await exited).toBe(143);
    expect(readFileSync(join(stubDir, 'verbs.log'), 'utf8')).toContain('rclone:deletefile');
  });

  it('an archive that is missing or tiny is not kept', () => {
    const result = run(DUMP, { env: { STUB_BYTES: '10' } });
    expect(result.status).not.toBe(0);
    expect(result.verbs).toContain('rclone:deletefile');
    expect(result.verbs).not.toContain('rclone:moveto');
  });

  it('a dump that reports no collection is not kept', () => {
    const result = run(DUMP, { env: { STUB_FAIL: 'nocollections' } });
    expect(result.status).not.toBe(0);
    expect(result.verbs).toContain('rclone:deletefile');
    expect(result.verbs).not.toContain('rclone:moveto');
    expect(result.output).toContain('empty dump');
  });

  it('passes --db only when the URI names no database', () => {
    writeFileSync(
      envFile,
      `MONGODB_URI='mongodb+srv://u:${PROD_PASSWORD}@cluster0.ab1cd.mongodb.net/?retryWrites=true'\n`,
    );
    const missing = run(DUMP);
    expect(missing.status).not.toBe(0);
    expect(missing.output).toContain('DUMP_DB');
    const given = run(DUMP, { env: { DUMP_DB: 'farol' } });
    expect(given.status).toBe(0);
    expect(given.calls).toContain('--db farol');
  });

  it('reads an unquoted value in the env file too', () => {
    writeFileSync(envFile, `MONGODB_URI=${PROD_URI}\n`);
    expect(run(DUMP).status).toBe(0);
  });

  it.each([
    ['a missing env file', { BACKEND_ENV_FILE: '/nonexistent/backend.env' }, 'cannot read'],
    ['a missing bucket', { R2_BACKUP_BUCKET: '' }, 'R2_BACKUP_BUCKET'],
    ['a bad bucket name', { R2_BACKUP_BUCKET: 'Bad Bucket!' }, 'R2_BACKUP_BUCKET'],
    ['a bad account id', { R2_BACKUP_ACCOUNT_ID: 'nope' }, 'R2_BACKUP_ACCOUNT_ID'],
    ['an endpoint that is not https', { R2_BACKUP_ENDPOINT: 'http://example.com' }, 'R2 endpoint'],
    [
      'an endpoint that is not Cloudflare R2',
      { R2_BACKUP_ENDPOINT: 'https://example.com' },
      'R2 endpoint',
    ],
    ['a bad label', { DUMP_LABEL: 'Has Space' }, 'DUMP_LABEL'],
    ['no R2 key and no terminal', { R2_BACKUP_ACCESS_KEY_ID: '' }, 'R2_BACKUP_ACCESS_KEY_ID'],
  ])('refuses %s before running any container', (_name, env, message) => {
    const result = run(DUMP, { env });
    expect(result.status).not.toBe(0);
    expect(result.output).toContain(message);
    expect(result.calls).toBe('');
  });

  it('refuses when the env file has no usable MONGODB_URI, without showing the value', () => {
    writeFileSync(envFile, "MONGODB_URI='postgres://user:pw-should-not-print@host/db'\n");
    const result = run(DUMP);
    expect(result.status).not.toBe(0);
    expect(result.output).not.toContain('pw-should-not-print');
    expect(result.calls).toBe('');
    writeFileSync(envFile, "JWT_SECRET='x'\n");
    expect(run(DUMP).status).not.toBe(0);
  });

  it('refuses to run with xtrace on, which would print the secrets', () => {
    const result = run(DUMP, { bash: ['-x'] });
    expect(result.status).not.toBe(0);
    expect(result.calls).toBe('');
    expectNoSecrets(result.output);
  });
});

describe('deploy/restore-check.sh (#114, SC-15, SC-16)', () => {
  const baseEnv = { DRILL_MONGODB_URI: DRILL_URI };
  const listing = [
    'farol-prod-20261101T090000Z.archive',
    'farol-prod-20261201T090000Z.archive',
    'farol-prod-20261201T090000Z.archive.counts',
    'farol-prod-20261205T090000Z.archive.partial',
    'farol-prod-20261130T090000Z-pre-0012.archive',
  ].join('\n');

  it('restores the latest complete dump, checks it, and keeps every secret off command lines and output', () => {
    const result = run(RESTORE, { env: { ...baseEnv, STUB_LISTING: listing } });
    expect(result.status).toBe(0);
    expect(result.calls).toMatch(
      / cat r2:farol-backups\/mongodb\/farol-prod-20261201T090000Z\.archive \n/,
    );
    expect(result.calls).toContain('farol-prod-20261201T090000Z.archive.counts');
    expect(result.calls).toContain(
      'exec mongorestore --config=/tmp/restore.yml --gzip --archive --stopOnError',
    );
    expect(result.calls).not.toContain('--drop');
    expectNoSecrets(result.calls);
    expectNoSecrets(result.output);
    expect(result.output).toContain('RESULT: PASS');
    expect(result.output).toMatch(/Restore time: \d+ s\. Total time: \d+ s\./);
    expect(result.output).toMatch(/dump age: \d+ h/);
    // The temporary cluster's URI went to the containers as an environment variable only.
    const environments = readdirSync(stubDir)
      .filter((name) => name.startsWith('env.'))
      .map((name) => readFileSync(join(stubDir, name), 'utf8'));
    expect(environments.some((text) => text.includes(`DRILL_URI=${DRILL_URI}`))).toBe(true);
    expect(result.calls).toContain('-e DRILL_URI ');
    expect(result.calls).not.toContain(PROD_URI);
    expect(leftovers()).toEqual([]);
  });

  it('restores a named dump', () => {
    const result = run(RESTORE, {
      args: ['mongodb/farol-prod-20261101T090000Z.archive'],
      env: baseEnv,
    });
    expect(result.status).toBe(0);
    expect(result.calls).toMatch(
      / cat r2:farol-backups\/mongodb\/farol-prod-20261101T090000Z\.archive \n/,
    );
  });

  it.each([
    ['the same URI', PROD_URI],
    [
      'the same cluster with other credentials',
      'mongodb+srv://other:pw12345@cluster0.ab1cd.mongodb.net/?w=1',
    ],
    [
      'the same cluster by its shard hosts',
      'mongodb://other:pw12345@cluster0-shard-00-00.ab1cd.mongodb.net:27017,cluster0-shard-00-01.ab1cd.mongodb.net:27017/?ssl=true',
    ],
    [
      "a host of production's Atlas cluster id",
      'mongodb+srv://other:pw12345@another.ab1cd.mongodb.net/',
    ],
    ['the same host in other letters', 'mongodb+srv://other:pw12345@CLUSTER0.AB1CD.MONGODB.NET/'],
    [
      'the same host written with a trailing dot',
      'mongodb+srv://other:pw12345@cluster0.ab1cd.mongodb.net./',
    ],
    [
      "production's host behind a password with an unescaped slash",
      'mongodb+srv://other:pw/12345@cluster0.ab1cd.mongodb.net/?w=1',
    ],
    ['a host that is not a plain DNS name', 'mongodb://other:pw12345@[::1]:27017/?ssl=true'],
    ['a host with unexpected characters', 'mongodb://other:pw12345@host_name$.example.com/'],
  ])('refuses %s as the temporary cluster, before any container runs', (_name, uri) => {
    const result = run(RESTORE, { env: { DRILL_MONGODB_URI: uri } });
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('REFUSED');
    expect(result.calls).toBe('');
    expectNoSecrets(result.output);
  });

  it('refuses a URI that names a database', () => {
    const result = run(RESTORE, {
      env: {
        DRILL_MONGODB_URI: 'mongodb+srv://drill:pw12345@drillcluster.zz9yx.mongodb.net/farol',
      },
    });
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('names a database');
    expect(result.calls).toBe('');
  });

  it('refuses a target that already holds collections, without restoring', () => {
    const result = run(RESTORE, {
      env: { ...baseEnv, STUB_LISTING: listing, STUB_NOT_EMPTY: '1' },
    });
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('already holds collections');
    expect(result.calls).not.toContain('mongorestore');
  });

  it('exits non-zero when the checks fail', () => {
    const result = run(RESTORE, {
      env: { ...baseEnv, STUB_LISTING: listing, STUB_CHECK_FAIL: '1' },
    });
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('the checks failed');
  });

  it('exits non-zero when mongorestore fails, masking the URI in what it shows', () => {
    const result = run(RESTORE, {
      env: { ...baseEnv, STUB_LISTING: listing, STUB_FAIL: 'mongorestore' },
    });
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('delete the cluster');
    expectNoSecrets(result.output);
  });

  it('shows no document value when a tool fails: index and validation errors are cut before their values', () => {
    const result = run(RESTORE, {
      env: { ...baseEnv, STUB_LISTING: listing, STUB_FAIL: 'mongorestore' },
    });
    expect(result.status).not.toBe(0);
    expect(result.output).not.toContain('person@example.invalid');
    expect(result.output).not.toContain('+5511999990000');
    expect(result.output).toContain('E11000 duplicate key error collection: farol.users');
  });

  it('turns telemetry off in the mongosh scripts', () => {
    const result = run(RESTORE, { env: { ...baseEnv, STUB_LISTING: listing } });
    expect(result.status).toBe(0);
    const scripts = readdirSync(stubDir)
      .filter((name) => name.startsWith('stdin.'))
      .map((name) => readFileSync(join(stubDir, name), 'utf8'))
      .filter((text) => text.includes('connect(process.env.DRILL_URI)'));
    expect(scripts).toHaveLength(2);
    for (const script of scripts) expect(script.startsWith('disableTelemetry();')).toBe(true);
  });

  it('refuses a dump with no counts manifest', () => {
    const result = run(RESTORE, { env: { ...baseEnv, STUB_LISTING: listing, STUB_COUNTS: '' } });
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('counts manifest');
    expect(result.calls).not.toContain('mongorestore');
  });

  it('refuses the URI as an argument, and an argument that is not a dump key', () => {
    const env = { ...baseEnv, STUB_LISTING: listing };
    const asArgument = run(RESTORE, { args: [DRILL_URI], env });
    expect(asArgument.status).not.toBe(0);
    expect(asArgument.output).toContain("'latest' or an object key");
    const second = run(RESTORE, { args: ['latest', DRILL_URI], env });
    expect(second.status).not.toBe(0);
    expect(second.output).toContain('one argument at most');
    expect(second.calls).toBe('');
    const traversal = run(RESTORE, { args: ['../../etc/passwd'], env });
    expect(traversal.status).not.toBe(0);
    expect(traversal.calls).toBe('');
  });

  it('refuses without a temporary cluster URI when there is no terminal to ask on', () => {
    const result = run(RESTORE, { env: { DRILL_MONGODB_URI: '' } });
    expect(result.status).not.toBe(0);
    expect(result.calls).toBe('');
  });

  it('a dry run applies the production guard and runs no container', () => {
    const ok = run(RESTORE, { env: { ...baseEnv, DRY_RUN: '1' } });
    expect(ok.status).toBe(0);
    expect(ok.calls).toBe('');
    const refused = run(RESTORE, { env: { DRILL_MONGODB_URI: PROD_URI, DRY_RUN: '1' } });
    expect(refused.status).not.toBe(0);
  });
});

describe('deploy scripts: static checks', () => {
  const scripts = [DUMP, RESTORE];

  it.each(scripts)('%s fails closed and is executable', (script) => {
    const text = readFileSync(script, 'utf8');
    expect(text.startsWith('#!/usr/bin/env bash\n')).toBe(true);
    expect(text).toContain('set -euo pipefail');
    expect(spawnSync('test', ['-x', script]).status).toBe(0);
  });

  it.each(scripts)(
    '%s never prints the URI or a key, and never runs a command with them in its arguments',
    (script) => {
      const text = readFileSync(script, 'utf8');
      // The values are held in variables that no echo/printf of the scripts shows.
      expect(text).not.toMatch(
        /(echo|printf)[^\n|>]*\$\{?(mongodb_uri|production_uri|drill_uri|DRILL_MONGODB_URI|R2_BACKUP_SECRET_ACCESS_KEY|R2_BACKUP_ACCESS_KEY_ID)\b[^\n|>]*>&2/,
      );
      expect(text).not.toMatch(
        /\b(log|die)\b[^\n]*\$\{?(mongodb_uri|production_uri|drill_uri|DRILL_MONGODB_URI|R2_BACKUP_SECRET_ACCESS_KEY|R2_BACKUP_ACCESS_KEY_ID)\b/,
      );
      expect(text).not.toMatch(/--uri[ =]/);
      expect(text).not.toMatch(/console\./);
    },
  );

  const shellcheck = spawnSync('shellcheck', ['--version']);
  // CI's runners ship shellcheck; a machine without it skips the check, CI does not.
  it.skipIf(shellcheck.status !== 0 && !process.env.CI)('shellcheck is clean', () => {
    expect(shellcheck.status, 'shellcheck must be installed in CI').toBe(0);
    const result = spawnSync('shellcheck', ['-x', ...scripts], { encoding: 'utf8' });
    expect(result.stdout + result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
