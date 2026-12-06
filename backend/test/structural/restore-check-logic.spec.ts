// #114, TS-24: the checks that deploy/restore-check.sh runs in mongosh (is the target empty, do the
// restored counts equal the dump's, are the job runs and the migrations there) decide whether a
// backup is called good, so their logic is run here against a fake mongosh API. The scripts are
// read out of the shell file's heredocs, so what is tested is what is shipped.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runInNewContext } from 'vm';

const root = join(import.meta.dirname, '..', '..', '..');
const shell = readFileSync(join(root, 'deploy', 'restore-check.sh'), 'utf8');
const heredocs = [...shell.matchAll(/<<'JS'[^\n]*\n([\s\S]*?)\nJS\n/g)].map(
  (match) => match[1] ?? '',
);
const [emptyCheck, verifyCheck] = heredocs as [string, string];

interface FakeCollection {
  count: number;
  ttl?: boolean;
  rows?: Record<string, unknown>[];
}
type FakeCluster = Record<string, Record<string, FakeCollection>>;

class Quit extends Error {
  constructor(readonly code: number) {
    super(`quit(${code})`);
  }
}

function run(
  script: string,
  cluster: FakeCluster,
  dumpCounts = '',
): { out: string[]; code: number } {
  const out: string[] = [];
  const rows = (collection: FakeCollection | undefined) => {
    const chain = {
      sort: () => chain,
      limit: () => chain,
      toArray: () => collection?.rows ?? [],
    };
    return chain;
  };
  const database = (name: string) => ({
    getCollectionNames: () => Object.keys(cluster[name] ?? {}),
    getCollectionInfos: () =>
      Object.keys(cluster[name] ?? {}).map((collection) => ({ name: collection })),
    getCollection: (collection: string) => {
      const found = cluster[name]?.[collection];
      return {
        countDocuments: () => found?.count ?? 0,
        getIndexes: () => (found?.ttl ? [{ key: { _id: 1 } }, { expireAfterSeconds: 0 }] : []),
        find: () => rows(found),
      };
    },
  });
  const context = {
    process: { env: { DRILL_URI: 'mongodb://fake', DUMP_COUNTS: dumpCounts } },
    Date, // the script's `instanceof Date` must see the same Date as the fake rows
    disableTelemetry: () => undefined,
    print: (line: string) => out.push(line),
    quit: (code: number) => {
      throw new Quit(code);
    },
    connect: () => ({
      adminCommand: () => ({
        databases: [...Object.keys(cluster), 'admin', 'local', 'config'].map((name) => ({ name })),
      }),
      getSiblingDB: database,
    }),
  };
  try {
    runInNewContext(script, context);
    return { out, code: 0 };
  } catch (error) {
    if (error instanceof Quit) return { out, code: error.code };
    throw error;
  }
}

const job = (finishedAt: string, status?: string) => ({
  jobName: 'auctions-import',
  finishedAt: new Date(finishedAt),
  ...(status ? { status } : {}),
});
const migration = { _id: '0001-money', appliedAt: new Date('2026-11-01T00:00:00Z') };

function healthy(overrides: Partial<Record<string, FakeCollection>> = {}): FakeCluster {
  return {
    farol: {
      users: { count: 3 },
      jobexecutions: { count: 2, rows: [job('2026-12-05T09:00:00Z', 'SUCCESS')] },
      migrations: { count: 1, rows: [migration] },
      ...(overrides as Record<string, FakeCollection>),
    },
  };
}
const DUMP = 'farol.users\t3\nfarol.jobexecutions\t2\nfarol.migrations\t1\n';

describe('restore-check.sh: the scripts are in the file', () => {
  it('has the empty-target check and the verification script', () => {
    expect(heredocs).toHaveLength(2);
    expect(emptyCheck).toContain('NOT_EMPTY');
    expect(verifyCheck).toContain('RESULT: PASS');
  });
});

describe('restore-check.sh: empty-target check', () => {
  it('says EMPTY for a cluster with no user collection, whatever the system databases hold', () => {
    const result = run(emptyCheck, { admin: { 'system.users': { count: 1 } }, farol: {} });
    expect(result.out).toEqual(['EMPTY']);
  });

  it('says NOT_EMPTY as soon as a user database holds a collection', () => {
    expect(run(emptyCheck, { farol: { users: { count: 0 } } }).out).toEqual(['NOT_EMPTY']);
  });
});

describe('restore-check.sh: verification', () => {
  it('passes when every count equals the dump and the lists are there', () => {
    const result = run(verifyCheck, healthy(), DUMP);
    expect(result.code).toBe(0);
    expect(result.out).toContain('RESULT: PASS');
    expect(result.out).toContain('farol.users\t3 | 3\tOK');
  });

  it('prints job rows as time, job and status, with the legacy row without a status read as success', () => {
    const cluster = healthy({
      jobexecutions: {
        count: 2,
        rows: [job('2026-12-05T09:00:00Z', 'FAILED'), job('2026-12-04T09:00:00Z')],
      },
    });
    const text = run(verifyCheck, cluster, DUMP).out.join('\n');
    expect(text).toContain('2026-12-05T09:00:00.000Z\tauctions-import\tFAILED');
    expect(text).toContain('SUCCESS (no status: written before #36)');
    expect(text).toContain('0001-money\t2026-11-01T00:00:00.000Z');
  });

  it('fails when a collection came back with fewer documents than the dump', () => {
    const result = run(verifyCheck, healthy({ users: { count: 2 } }), DUMP);
    expect(result.code).toBe(1);
    expect(result.out).toContain('farol.users\t2 | 3\tDIFFERENT');
    expect(result.out.join('\n')).toContain('RESULT: FAIL');
  });

  it('fails when a collection came back with more documents than the dump', () => {
    const result = run(verifyCheck, healthy({ users: { count: 4 } }), DUMP);
    expect(result.code).toBe(1);
    expect(result.out).toContain('farol.users\t4 | 3\tDIFFERENT');
  });

  it('fails when a dumped collection is missing after the restore', () => {
    const cluster = healthy();
    const farol = cluster.farol ?? {};
    delete farol.users;
    const result = run(verifyCheck, cluster, DUMP);
    expect(result.code).toBe(1);
    expect(result.out).toContain('farol.users\t- | 3\tMISSING AFTER RESTORE');
  });

  it('fails when the restore holds a collection the dump did not', () => {
    const result = run(verifyCheck, healthy({ extras: { count: 1 } }), DUMP);
    expect(result.code).toBe(1);
    expect(result.out).toContain('farol.extras\t1 | -\tNOT IN DUMP');
  });

  it('fails without any jobexecutions row, and without any migrations row', () => {
    const noJobs = run(verifyCheck, healthy({ jobexecutions: { count: 0, rows: [] } }), DUMP);
    expect(noJobs.code).toBe(1);
    expect(noJobs.out).toContain('no jobexecutions rows');
    const noMigrations = run(verifyCheck, healthy({ migrations: { count: 0, rows: [] } }), DUMP);
    expect(noMigrations.code).toBe(1);
    expect(noMigrations.out).toContain('no migrations rows');
  });

  it('accepts fewer documents in a collection with a TTL index: they expire after the dump', () => {
    const cluster = healthy({ loginAttempts: { count: 1, ttl: true } });
    const result = run(verifyCheck, cluster, `${DUMP}farol.loginAttempts\t4\n`);
    expect(result.code).toBe(0);
    expect(result.out.join('\n')).toContain(
      'farol.loginAttempts\t1 | 4\tOK (TTL: expired since the dump)',
    );
  });

  it('still fails a TTL collection that has more documents than the dump, and any other that has fewer', () => {
    const more = run(
      verifyCheck,
      healthy({ loginAttempts: { count: 5, ttl: true } }),
      `${DUMP}farol.loginAttempts\t4\n`,
    );
    expect(more.code).toBe(1);
    const fewerWithoutTtl = run(
      verifyCheck,
      healthy({ loginAttempts: { count: 1 } }),
      `${DUMP}farol.loginAttempts\t4\n`,
    );
    expect(fewerWithoutTtl.code).toBe(1);
  });
});
