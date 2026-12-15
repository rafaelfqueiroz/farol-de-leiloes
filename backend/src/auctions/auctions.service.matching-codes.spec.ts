// SPEC-008 BR-008-15, DL-008-05 / AR-35: the codes of the properties that match a filter set NOW, for
// the baseline of a saved filter's alerts. It is the search's own filter, never a second
// implementation: the pipeline is exactly the search's filter stages at the clock's now, followed
// by a projection of the code alone (no sort, no page), bounded in time like the search. That the
// stages select what the search returns, over a real catalogue, is
// test/integration/saved-filter-alerts.spec.ts.
import { Decimal128 } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { AuctionsService } from './auctions.service.js';
import { DomainError } from '../common/errors/domain-error.js';
import { Decimal } from '../common/money/money.js';
import { filterStages, type QueryFilters } from './utils/auction-search.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { FakeQuery } from '../../test/fakes/fake-query.js';

type Deps = ConstructorParameters<typeof AuctionsService>;
const NOW = new Date('2026-01-15T12:00:00.000Z');

function build(result: unknown, maxTimeMs?: number) {
  const query = new FakeQuery(result);
  const repo = { aggregate: vi.fn().mockReturnValue(query) };
  const configService = {
    get: vi
      .fn()
      .mockReturnValue(maxTimeMs === undefined ? undefined : { cache: {}, search: { maxTimeMs } }),
  };
  const clock = new FakeClock(NOW);
  const service = new AuctionsService(
    repo as unknown as Deps[0],
    {} as Deps[1],
    configService as unknown as Deps[2],
    clock,
  );
  return { service, repo, clock };
}

const FILTERS: QueryFilters = {
  state: 'RN',
  minPrice: new Decimal('100000'),
  minDiscount: new Decimal('30'),
};

describe('AuctionsService.findMatchingCodes (BR-008-15)', () => {
  it('runs the search’s own filter stages at the clock’s now, then projects the code only', async () => {
    const { service, repo } = build([{ code: 'A1' }, { code: 'A2' }]);

    await expect(service.findMatchingCodes(FILTERS)).resolves.toEqual(['A1', 'A2']);

    expect(repo.aggregate).toHaveBeenCalledWith(
      [...filterStages(FILTERS, NOW, false), { $project: { _id: 0, code: 1 } }],
      { maxTimeMS: 5000 },
    );
  });

  it('a minimum discount adds the computed fields, then a $match on _discount, then the code projection (BR-005-10)', async () => {
    const { service, repo } = build([]);

    await service.findMatchingCodes({ minDiscount: new Decimal('30') });

    const [stages] = repo.aggregate.mock.calls[0] as [Record<string, unknown>[]];
    const addsDiscount = stages.findIndex(
      (stage) => '$addFields' in stage && '_discount' in (stage['$addFields'] as object),
    );
    expect(addsDiscount).toBeGreaterThan(0);
    expect(stages[stages.length - 2]).toEqual({
      $match: { _discount: { $gte: Decimal128.fromString('30') } },
    });
    expect(stages[stages.length - 1]).toEqual({ $project: { _id: 0, code: 1 } });
    expect(addsDiscount).toBeLessThan(stages.length - 2);
  });

  it('has no sort, skip or limit stage: every match, not a page', async () => {
    const { service, repo } = build([]);

    await service.findMatchingCodes(FILTERS);

    const [stages] = repo.aggregate.mock.calls[0] as [Record<string, unknown>[]];
    const names = stages.flatMap((stage) => Object.keys(stage));
    expect(names).not.toContain('$sort');
    expect(names).not.toContain('$skip');
    expect(names).not.toContain('$limit');
  });

  it('with no criteria it is every ACTIVE property (the search with no filter)', async () => {
    const { service, repo } = build([]);

    await service.findMatchingCodes({});

    expect(repo.aggregate).toHaveBeenCalledWith(
      [...filterStages({}, NOW, false), { $project: { _id: 0, code: 1 } }],
      expect.anything(),
    );
  });

  it('follows the clock: a later now is a later bound in the same stages', async () => {
    const { service, repo, clock } = build([]);
    const later = new Date('2026-01-16T00:00:00.001Z');
    clock.set(later);

    await service.findMatchingCodes({});

    expect(repo.aggregate).toHaveBeenCalledWith(
      [...filterStages({}, later, false), { $project: { _id: 0, code: 1 } }],
      expect.anything(),
    );
  });

  it('SEARCH_MAX_TIME_MS bounds it (AR-35)', async () => {
    const { service, repo } = build([], 1234);

    await service.findMatchingCodes({});

    expect(repo.aggregate).toHaveBeenCalledWith(expect.anything(), { maxTimeMS: 1234 });
  });

  it('a query past its time limit is SEARCH_BUSY, never an unhandled fault (AR-35)', async () => {
    const { service } = build(Object.assign(new Error('time limit'), { code: 50 }));

    await expect(service.findMatchingCodes({})).rejects.toEqual(new DomainError('SEARCH_BUSY'));
  });

  it('ignores a row with no text code (a document that cannot be reported by code)', async () => {
    const { service } = build([{ code: 'A1' }, {}, { code: null }, { code: 5 }]);

    await expect(service.findMatchingCodes({})).resolves.toEqual(['A1']);
  });
});
