// AR-29 / DV-34: the runner applies pending migrations in order, records each once it succeeds,
// skips what is recorded and stops at the first failure. The MongoDB log and a real migration are
// covered by test/integration/migrations.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { mongo } from 'mongoose';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { FakeMigrationLog } from '../../test/fakes/fake-migration-log.js';
import type { Migration } from './migration.js';
import { assertMigrationOrder, MigrationFailedError, runMigrations } from './migration-runner.js';
import { MIGRATIONS } from './registry.js';

const NOW = new Date('2026-11-03T12:00:00.000Z');
// The runner hands the database to each `up` and never touches it itself.
const DB = { databaseName: 'not-a-real-database' } as unknown as mongo.Db;

function migration(
  id: string,
  up: Migration['up'] = async () => undefined,
  contract?: true,
): Migration {
  return { id, description: `does ${id}`, up: vi.fn(up), ...(contract ? { contract } : {}) };
}

function run(migrations: readonly Migration[], log = new FakeMigrationLog()) {
  return runMigrations(DB, migrations, log, new FakeClock(NOW));
}

describe('runMigrations', () => {
  it('applies every pending migration in registry order, recording each with the clock time', async () => {
    const order: string[] = [];
    const first = migration('0001-first', async (db) => {
      expect(db).toBe(DB);
      order.push('0001-first');
    });
    const second = migration('0002-second', async () => {
      order.push('0002-second');
    });
    const log = new FakeMigrationLog();

    await expect(run([first, second], log)).resolves.toEqual({
      applied: ['0001-first', '0002-second'],
      skipped: [],
      contractApplied: [],
    });
    expect(order).toEqual(['0001-first', '0002-second']);
    expect([...log.records]).toEqual([
      ['0001-first', NOW],
      ['0002-second', NOW],
    ]);
  });

  it('skips a recorded migration and leaves its record as it was', async () => {
    const earlier = new Date('2026-10-01T00:00:00.000Z');
    const first = migration('0001-first');
    const second = migration('0002-second');
    const log = new FakeMigrationLog({ '0001-first': earlier });

    await expect(run([first, second], log)).resolves.toEqual({
      applied: ['0002-second'],
      skipped: ['0001-first'],
      contractApplied: [],
    });
    expect(first.up).not.toHaveBeenCalled();
    expect(log.records.get('0001-first')).toBe(earlier);
  });

  it('is a no-op the second time: nothing runs, nothing is recorded again', async () => {
    const only = migration('0001-only');
    const log = new FakeMigrationLog();

    await run([only], log);
    await expect(run([only], log)).resolves.toEqual({
      applied: [],
      skipped: ['0001-only'],
      contractApplied: [],
    });
    expect(only.up).toHaveBeenCalledTimes(1);
    expect(log.records.size).toBe(1);
  });

  it('stops at the first failure: it is not recorded and nothing after it runs', async () => {
    const first = migration('0001-first');
    const failing = migration('0002-failing', async () => {
      throw new Error('E11000 something went wrong');
    });
    const third = migration('0003-third');
    const log = new FakeMigrationLog();

    const failure = await run([first, failing, third], log).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MigrationFailedError);
    expect(failure).toMatchObject({
      migrationId: '0002-failing',
      message: 'Migration 0002-failing failed, nothing after it ran: E11000 something went wrong',
    });
    expect((failure as MigrationFailedError).failure).toEqual(
      new Error('E11000 something went wrong'),
    );
    expect(third.up).not.toHaveBeenCalled();
    expect([...log.records.keys()]).toEqual(['0001-first']);
  });

  it('retries a failed migration on the next run, and then goes on', async () => {
    let attempts = 0;
    const flaky = migration('0001-flaky', async () => {
      attempts += 1;
      if (attempts === 1) throw 'connection reset';
    });
    const next = migration('0002-next');
    const log = new FakeMigrationLog();

    await expect(run([flaky, next], log)).rejects.toThrow(
      'Migration 0001-flaky failed, nothing after it ran: connection reset',
    );
    await expect(run([flaky, next], log)).resolves.toEqual({
      applied: ['0001-flaky', '0002-next'],
      skipped: [],
      contractApplied: [],
    });
  });

  it('warns about recorded ids the code does not know, and leaves them alone (DV-33)', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const log = new FakeMigrationLog({ '0009-from-a-newer-image': NOW });

    await expect(run([migration('0001-first')], log)).resolves.toEqual({
      applied: ['0001-first'],
      skipped: [],
      contractApplied: [],
    });
    expect(warn).toHaveBeenCalledWith(
      'Applied migrations this code does not know (left as they are): 0009-from-a-newer-image',
    );
    expect(log.records.has('0009-from-a-newer-image')).toBe(true);
  });

  it('refuses a registry out of order before touching the log', async () => {
    const log = new FakeMigrationLog();
    const appliedIds = vi.spyOn(log, 'appliedIds');

    await expect(run([migration('0002-b'), migration('0001-a')], log)).rejects.toThrow(
      'Migration "0001-a" is listed after "0002-b": ids must ascend (AR-29)',
    );
    expect(appliedIds).not.toHaveBeenCalled();
  });
});

describe('assertMigrationOrder', () => {
  it('accepts ascending NNNN-short-title ids, and an empty list', () => {
    expect(() => assertMigrationOrder([])).not.toThrow();
    expect(() =>
      assertMigrationOrder([migration('0001-a'), migration('0002-b-c'), migration('0010-d1')]),
    ).not.toThrow();
  });

  it('refuses a duplicate id', () => {
    expect(() => assertMigrationOrder([migration('0001-a'), migration('0001-a')])).toThrow(
      'ids must ascend',
    );
  });

  it.each(['1-a', '0001', '0001-', '0001_a', '0001-Money', '0001-a--b', 'abcd-a'])(
    'refuses the malformed id %s',
    (id) => {
      expect(() => assertMigrationOrder([migration(id)])).toThrow('is not NNNN-short-title');
    },
  );

  it('holds for the real registry', () => {
    expect(() => assertMigrationOrder(MIGRATIONS)).not.toThrow();
    expect(MIGRATIONS.map((m) => m.id)).toEqual([
      '0001-money-decimal128',
      '0002-saved-filter-price-bounds',
      '0003-account-tokens',
      '0004-admin-capability',
      '0005-admin-access-indexes',
      '0006-subscription-indexes',
      '0007-billing-indexes',
      '0008-consent-indexes',
      '0009-privacy-rights-indexes',
      '0010-retention-legal-indexes',
      '0011-erase-legacy-profile-fields',
      '0012-auction-import-model',
      '0013-support-requests-indexes',
      '0014-account-status-events-indexes',
      '0015-auction-search-indexes',
      '0016-saved-filter-names',
      '0017-reminders-model',
      '0018-reminders-unique-sending',
      '0019-spec-007-contract',
      '0020-notification-preferences-indexes',
      '0021-saved-filter-alerts-indexes',
      '0022-digest-indexes',
      '0023-office-indexes',
    ]);
  });
});

// AR-28, DV-33, #280: the deploy job must not roll back past a contract release, so the runner
// reports each contract migration it applies, as soon as it is recorded.
describe('runMigrations: contract migrations', () => {
  function runReporting(migrations: readonly Migration[], log = new FakeMigrationLog()) {
    const reported: string[] = [];
    const result = runMigrations(
      DB,
      migrations,
      log,
      new FakeClock(NOW),
      new Logger('Test'),
      (id) => reported.push(id),
    );
    return { result, reported };
  }

  it('reports a contract migration it applied, after recording it', async () => {
    const log = new FakeMigrationLog();
    const seen: boolean[] = [];
    const reported: string[] = [];
    await runMigrations(
      DB,
      [migration('0001-expand'), migration('0002-contract', undefined, true)],
      log,
      new FakeClock(NOW),
      new Logger('Test'),
      (id) => {
        seen.push(log.records.has(id));
        reported.push(id);
      },
    );
    expect(reported).toEqual(['0002-contract']);
    expect(seen).toEqual([true]);
  });

  it('does not report a contract migration applied by an earlier run', async () => {
    const log = new FakeMigrationLog({ '0002-contract': new Date('2026-10-01T00:00:00.000Z') });
    const { result, reported } = runReporting(
      [migration('0001-expand'), migration('0002-contract', undefined, true)],
      log,
    );
    await result;
    expect(reported).toEqual([]);
  });

  it('does not report a migration that is not a contract step', async () => {
    const { result, reported } = runReporting([migration('0001-expand'), migration('0002-more')]);
    await result;
    expect(reported).toEqual([]);
  });

  it('still reports a contract migration applied before a later one failed', async () => {
    const { result, reported } = runReporting([
      migration('0001-contract', undefined, true),
      migration('0002-broken', async () => {
        throw new Error('boom');
      }),
    ]);
    await expect(result).rejects.toBeInstanceOf(MigrationFailedError);
    expect(reported).toEqual(['0001-contract']);
  });

  it('does not report a contract migration whose up failed', async () => {
    const { result, reported } = runReporting([
      migration(
        '0001-contract',
        async () => {
          throw new Error('boom');
        },
        true,
      ),
    ]);
    await expect(result).rejects.toBeInstanceOf(MigrationFailedError);
    expect(reported).toEqual([]);
  });

  it('lists the contract ids in the run result too, and none for a plain run', async () => {
    const { result } = runReporting([migration('0001-contract', undefined, true)]);
    await expect(result).resolves.toMatchObject({ contractApplied: ['0001-contract'] });
    await expect(run([migration('0001-plain')])).resolves.toMatchObject({ contractApplied: [] });
  });
});
