// SPEC-008 BR-008-22..25, BR-008-32, AR-35 (#8): which run a tick works on, how it pages the accounts
// and when it stops or ends. Fakes only (TS-03, TS-06).
import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../test/fakes/fake-clock.js';
import type { ImportRunService } from '../../auctions/import-runs/import-run.service.js';
import type { FavoritesJobReader } from '../../favorites/favorites-job-reader.service.js';
import type { SavedFiltersJobReader } from '../../saved-filters/saved-filters-job-reader.service.js';
import type { DigestAccountResult, DigestAccountService } from './digest-account.service.js';
import type { DigestDeliveriesRepository } from './digest-deliveries.repository.js';
import { DIGEST_TICK_BUDGET_MS, DigestRunService } from './digest-run.service.js';
import type { DigestRunRecord, DigestRunsRepository } from './digest-runs.repository.js';

const NOW = new Date('2099-01-16T10:00:00.000Z');
const UPDATE = new Date('2099-01-16T09:40:00.000Z');
const BEFORE = new Date('2099-01-15T10:00:00.000Z');

const record = (changes: Partial<DigestRunRecord> = {}): DigestRunRecord => ({
  id: 'r1',
  day: '2099-01-16',
  kind: 'SEND',
  importRunId: 'i1',
  dataDate: '2099-01-16',
  upTo: UPDATE,
  finishedAt: null,
  lastAccountId: null,
  paged: false,
  resumeAt: null,
  counts: {},
  ...changes,
});

function build() {
  const clock = new FakeClock(NOW);
  const runs = {
    find: vi.fn().mockResolvedValue(null),
    open: vi.fn().mockImplementation((opened: DigestRunRecord) => Promise.resolve(record(opened))),
    findCoveredUpTo: vi.fn().mockResolvedValue(BEFORE),
    // The digest has been on since a finished first run.
    findLatestPrime: vi
      .fn()
      .mockResolvedValue(record({ id: 'p0', kind: 'PRIME', upTo: BEFORE, finishedAt: BEFORE })),
    findOffSeenAt: vi.fn().mockResolvedValue(null),
    markOff: vi.fn(),
    openPrime: vi
      .fn()
      .mockImplementation((day: string, at: Date) =>
        Promise.resolve(record({ day, kind: 'PRIME', upTo: at, importRunId: null })),
      ),
    supersede: vi.fn(),
    endIncompleteBefore: vi.fn().mockResolvedValue([]),
    record: vi.fn(),
    markPaged: vi.fn(),
    pause: vi.fn(),
    finish: vi.fn().mockImplementation((_id, _at, outcome) => Promise.resolve({ outcome })),
  };
  const deliveries = {
    findDueByJob: vi.fn().mockResolvedValue([]),
    hasPendingByJob: vi.fn().mockResolvedValue(false),
    closeRestByJob: vi.fn(),
  };
  const results: DigestAccountResult[] = [];
  const accounts = {
    changeWindow: vi.fn().mockReturnValue({}),
    deliver: vi.fn(() => Promise.resolve(results.shift() ?? 'SENT')),
  };
  const imports = {
    lastCompletedUpdate: vi
      .fn()
      .mockResolvedValue({ importRunId: 'i1', brasiliaDate: '2099-01-16', completedAt: UPDATE }),
    findOpen: vi.fn().mockResolvedValue([]),
  };
  const page = (accountIds: string[]) => ({
    pageAccountIdsByJob: vi.fn().mockResolvedValue({ accountIds, next: null }),
  });
  const favorites = page(['a', 'b']);
  const savedFilters = page(['b', 'c']);
  const service = new DigestRunService(
    runs as unknown as DigestRunsRepository,
    deliveries as unknown as DigestDeliveriesRepository,
    accounts as unknown as DigestAccountService,
    imports as unknown as ImportRunService,
    favorites as unknown as FavoritesJobReader,
    savedFilters as unknown as SavedFiltersJobReader,
    clock,
  );
  const delivered = () => (accounts.deliver.mock.calls as unknown[][]).map((call) => call[0]);
  return { service, clock, runs, deliveries, accounts, imports, favorites, results, delivered };
}

describe('DigestRunService.advance', () => {
  it('BR-008-25: with no run due, reads no account', async () => {
    const { service, imports, favorites } = build();
    imports.lastCompletedUpdate.mockResolvedValue(null);

    await expect(service.advance()).resolves.toBeNull();

    expect(favorites.pageAccountIdsByJob).not.toHaveBeenCalled();
  });

  it('opens the day’s run, delivers each account of both readers once and finishes it', async () => {
    const { service, runs, delivered, results } = build();
    results.push('SENT', 'SKIPPED', 'RETRY');

    await expect(service.advance()).resolves.toEqual({ outcome: 'SUCCESS' });

    expect(delivered()).toEqual(['a', 'b', 'c']);
    expect(runs.record.mock.calls).toEqual([
      ['r1', 'SENT', 'a'],
      ['r1', null, 'b'],
      ['r1', null, 'c'],
    ]);
    expect(runs.markPaged).toHaveBeenCalledWith('r1');
  });

  it('ends as a partial failure when an account was given up', async () => {
    const { service, runs } = build();
    runs.find.mockResolvedValue(record({ paged: true, counts: { FAILED: 1 } }));

    await expect(service.advance()).resolves.toEqual({ outcome: 'PARTIAL_FAILURE' });
  });

  it('does not finish while an account is still to be retried', async () => {
    const { service, deliveries, runs } = build();
    deliveries.hasPendingByJob.mockResolvedValue(true);

    await expect(service.advance()).resolves.toBeNull();

    expect(runs.finish).not.toHaveBeenCalled();
  });

  it('goes on with today’s run: due retries first, then after the cursor', async () => {
    const { service, runs, deliveries, favorites, delivered } = build();
    runs.find.mockResolvedValue(record({ lastAccountId: 'a' }));
    deliveries.findDueByJob.mockResolvedValue(['z']);

    await service.advance();

    expect(delivered()[0]).toBe('z');
    expect(runs.record.mock.calls[0]).toEqual(['r1', 'SENT', undefined]);
    expect(favorites.pageAccountIdsByJob).toHaveBeenCalledWith({ after: 'a', limit: 50 });
  });

  it('asks each reader for the page after the merged one', async () => {
    const { service, favorites, delivered } = build();
    favorites.pageAccountIdsByJob
      .mockResolvedValueOnce({ accountIds: ['a', 'b'], next: 'b' })
      .mockResolvedValueOnce({ accountIds: ['d'], next: null });

    await service.advance();

    expect(favorites.pageAccountIdsByJob).toHaveBeenCalledTimes(2);
    expect(delivered()).toContain('d');
  });

  it('waits until the pause is over', async () => {
    const { service, runs, deliveries } = build();
    runs.find.mockResolvedValue(record({ resumeAt: new Date(NOW.getTime() + 1) }));

    await expect(service.advance()).resolves.toBeNull();

    expect(deliveries.findDueByJob).not.toHaveBeenCalled();
  });

  it.each([['due retries'], ['a page']])(
    'BR-008-32: the daily quota met in %s pauses the run for an hour, cursor unmoved',
    async (where) => {
      const { service, runs, deliveries, results, delivered } = build();
      if (where === 'due retries') deliveries.findDueByJob.mockResolvedValue(['z', 'y']);
      results.push('QUOTA');

      await expect(service.advance()).resolves.toBeNull();

      expect(delivered()).toHaveLength(1);
      expect(runs.record).not.toHaveBeenCalled();
      expect(runs.pause).toHaveBeenCalledWith('r1', new Date(NOW.getTime() + 3_600_000));
    },
  );

  it.each([
    ['its time is up', DIGEST_TICK_BUDGET_MS],
    ['the day is over', 24 * 3_600_000],
  ])('stops when %s, leaving the rest for a later tick', async (_case, elapsed) => {
    const { service, clock, accounts, runs } = build();
    accounts.deliver.mockImplementationOnce(() => {
      clock.advance(elapsed);
      return Promise.resolve('SENT');
    });

    await expect(service.advance()).resolves.toBeNull();

    expect(accounts.deliver).toHaveBeenCalledTimes(1);
    expect(runs.markPaged).not.toHaveBeenCalled();
  });

  it('stops before the retries and before the first page when its time is already up', async () => {
    const { service, clock, deliveries, favorites } = build();
    deliveries.findDueByJob.mockImplementation(() => {
      clock.advance(DIGEST_TICK_BUDGET_MS);
      return Promise.resolve([]);
    });

    await expect(service.advance()).resolves.toBeNull();

    expect(favorites.pageAccountIdsByJob).not.toHaveBeenCalled();
  });

  describe('the first run (DL-008-05)', () => {
    const first = () => {
      const built = build();
      built.runs.findLatestPrime.mockResolvedValue(null);
      built.runs.findCoveredUpTo.mockResolvedValue(null);
      return built;
    };
    const unfinished = () => record({ id: 'p1', kind: 'PRIME', upTo: BEFORE });

    it('opens as PRIME, up to now, and closes what it did not page before ending', async () => {
      const { service, runs, deliveries } = first();

      await service.advance();

      expect(runs.openPrime).toHaveBeenCalledWith('2099-01-16', NOW, null);
      expect(runs.supersede).toHaveBeenCalledWith(NOW);
      expect(deliveries.closeRestByJob).toHaveBeenCalledWith(NOW);
      expect(runs.finish).toHaveBeenCalled();
    });

    it('a SEND closes nothing', async () => {
      const { service, deliveries } = build();

      await service.advance();

      expect(deliveries.closeRestByJob).not.toHaveBeenCalled();
    });

    it('opens nothing while an import is open', async () => {
      const { service, runs, imports } = first();
      imports.findOpen.mockResolvedValue([{}]);

      await expect(service.advance()).resolves.toBeNull();

      expect(runs.openPrime).not.toHaveBeenCalled();
    });

    it('goes on with the unfinished one', async () => {
      const { service, runs } = first();
      runs.findLatestPrime.mockResolvedValue(unfinished());

      await service.advance();

      expect(runs.openPrime).not.toHaveBeenCalled();
      expect(runs.markPaged).toHaveBeenCalledWith('p1');
    });

    it('starts over when the switch was seen off since, before today’s unfinished SEND', async () => {
      const { service, runs } = build();
      const offSeenAt = new Date(NOW.getTime() - 1);
      runs.findOffSeenAt.mockResolvedValue(offSeenAt);
      runs.find.mockResolvedValue(record());

      await service.advance();

      expect(runs.openPrime).toHaveBeenCalledWith('2099-01-16', NOW, offSeenAt);
    });

    it('does nothing when the day’s first run already finished', async () => {
      const { service, runs, favorites } = first();
      runs.openPrime.mockResolvedValue(record({ kind: 'PRIME', finishedAt: NOW }));

      await expect(service.advance()).resolves.toBeNull();

      expect(favorites.pageAccountIdsByJob).not.toHaveBeenCalled();
    });
  });

  it('AR-03: ends the unfinished runs of earlier days, but those from before the switch was off', async () => {
    const { service, runs } = build();
    const offSeenAt = new Date(NOW.getTime() - 3_600_000);
    const left = record({ day: '2099-01-15', upTo: BEFORE });
    runs.findOffSeenAt.mockResolvedValue(offSeenAt);
    runs.endIncompleteBefore.mockResolvedValue([left]);

    await expect(service.endIncomplete()).resolves.toEqual([left]);

    expect(runs.endIncompleteBefore).toHaveBeenCalledWith('2099-01-16', offSeenAt, NOW);
  });

  it('notes the switch off at this instant', async () => {
    const { service, runs } = build();

    await service.markSwitchedOff();

    expect(runs.markOff).toHaveBeenCalledWith(NOW);
  });
});
