import { describe, expect, it, vi } from 'vitest';
import { serverOperators } from '../common/mongo/query-safety.js';
import { DomainError } from '../common/errors/domain-error.js';
import { Decimal } from '../common/money/money.js';
import { AuctionsService } from './auctions.service.js';
import { activeAuctionFilter } from './utils/auction-filters.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { FakeQuery } from '../../test/fakes/fake-query.js';

type ServiceDeps = ConstructorParameters<typeof AuctionsService>;

// TS-06: the service's "now" is a fixed instant from the injected clock.
const NOW = new Date('2026-01-15T12:00:00.000Z');

// SC-10, TS-13 (the real-database half lives in test/integration): the search is built from text and
// finite Decimals only, and anything else is refused with VALIDATION_FAILED (AR-34, AR-37). The
// stages themselves are held by utils/auction-search.spec.ts.
describe('AuctionsService.query (SC-10)', () => {
  function build() {
    const aggregate = vi.fn().mockImplementation(() => ({ exec: vi.fn().mockResolvedValue([]) }));
    const repo = { aggregate };
    const service = new AuctionsService(
      repo as unknown as ServiceDeps[0],
      {} as ServiceDeps[1],
      { get: vi.fn().mockReturnValue(undefined) } as unknown as ServiceDeps[2],
      new FakeClock(NOW),
    );
    return { service, repo };
  }

  const page = { page: 1, pageSize: 10 };

  it.each([
    ['state', { state: { $ne: null } }],
    ['city', { city: { $regex: '.*' } }],
    ['city', { city: ['Santos', { $gt: '' }] }],
    ['neighborhood', { neighborhood: { $ne: null } }],
    ['propertyType', { propertyType: { $ne: null } }],
    ['modality', { modality: { $ne: null } }],
    ['modality', { modality: ['AUCTION', 7] }],
    ['paymentMethods', { paymentMethods: [{ $ne: null }] }],
    ['occupancy', { occupancy: { $ne: null } }],
    ['sort', { sort: { $ne: null } }],
    ['minPrice', { minPrice: '10' }],
    ['minPrice', { minPrice: 10 }],
    ['minPrice', { minPrice: new Decimal(Number.NaN) }],
    ['maxPrice', { maxPrice: new Decimal(Number.POSITIVE_INFINITY) }],
    ['maxPrice', { maxPrice: { $gt: 0 } }],
    ['minDiscount', { minDiscount: 40 }],
    ['minDiscount', { minDiscount: { $gt: 0 } }],
  ])(
    'refuses an operator, a non-Decimal or a non-finite value for %s with VALIDATION_FAILED',
    async (field, bad) => {
      const { service, repo } = build();

      await expect(
        service.query(bad as unknown as Parameters<AuctionsService['query']>[0], page),
      ).rejects.toEqual(new DomainError('VALIDATION_FAILED', { fields: [field] }));
      expect(repo.aggregate).not.toHaveBeenCalled();
    },
  );

  it('runs the page and the count as two aggregations over one clock reading', async () => {
    const { service, repo } = build();

    await expect(service.query({ state: 'rn' }, page)).resolves.toMatchObject({
      items: [],
      total: 0,
    });

    expect(repo.aggregate).toHaveBeenCalledTimes(2);
  });
});

describe('AuctionsService code lookups (SC-10)', () => {
  function build(found: unknown = null) {
    const exec = vi.fn().mockResolvedValue(found);
    const repo = { findOne: vi.fn().mockReturnValue({ exec }) };
    const service = new AuctionsService(
      repo as unknown as ServiceDeps[0],
      {} as ServiceDeps[1],
      { get: vi.fn().mockReturnValue(undefined) } as unknown as ServiceDeps[2],
      new FakeClock(NOW),
    );
    return { service, repo };
  }

  const operator = { $ne: null } as unknown as string;

  it('findByCode compares the code by equality, among every property: a gone one is reachable (BR-004-17)', async () => {
    const { service, repo } = build();

    await expect(service.findByCode('A1')).resolves.toBeNull();
    expect(repo.findOne).toHaveBeenCalledWith({ code: { $eq: 'A1' } });
  });

  it('findByCode finds nothing, and never queries, for a non-string code', async () => {
    const { service, repo } = build();

    await expect(service.findByCode(operator)).resolves.toBeNull();
    expect(repo.findOne).not.toHaveBeenCalled();
  });

  it('findDocumentByCode compares the code by equality', async () => {
    const doc = { code: 'A1' };
    const { service, repo } = build(doc);

    await expect(service.findDocumentByCode('A1')).resolves.toBe(doc);
    expect(repo.findOne).toHaveBeenCalledWith({ code: { $eq: 'A1' } });
  });

  it('findDocumentByCode finds nothing, and never queries, for a non-string code', async () => {
    const { service, repo } = build({ code: 'A1' });

    await expect(service.findDocumentByCode(operator)).resolves.toBeNull();
    expect(repo.findOne).not.toHaveBeenCalled();
  });
});

describe('AuctionsService document id lookups (AR-09, SC-10)', () => {
  function build() {
    const exec = vi.fn().mockResolvedValue(null);
    const repo = { findOne: vi.fn().mockReturnValue({ exec }) };
    const service = new AuctionsService(
      repo as unknown as ServiceDeps[0],
      {} as ServiceDeps[1],
      { get: vi.fn().mockReturnValue(undefined) } as unknown as ServiceDeps[2],
      new FakeClock(NOW),
    );
    return { service, repo, exec };
  }

  it('compares the document id by equality, including unavailable auctions', async () => {
    const { service, repo, exec } = build();
    const doc = { code: 'A1', available: false };
    exec.mockResolvedValue(doc);

    await expect(service.findDocumentById('64b000000000000000000001')).resolves.toBe(doc);
    expect(repo.findOne).toHaveBeenCalledWith({ _id: { $eq: '64b000000000000000000001' } });
  });

  it('finds nothing and never queries for an operator object', async () => {
    const { service, repo } = build();

    await expect(service.findDocumentById({ $ne: null } as unknown as string)).resolves.toBeNull();
    expect(repo.findOne).not.toHaveBeenCalled();
  });

  it.each(['not-an-id', '', 'abcdefghijkl', '64b00000000000000000000g'])(
    'finds nothing and never queries for malformed id %j',
    async (id) => {
      const { service, repo } = build();

      await expect(service.findDocumentById(id)).resolves.toBeNull();
      expect(repo.findOne).not.toHaveBeenCalled();
    },
  );

  it('propagates database failures for a valid id', async () => {
    const { service, exec } = build();
    const databaseError = new Error('database unavailable');
    exec.mockRejectedValue(databaseError);

    await expect(service.findDocumentById('64b000000000000000000001')).rejects.toBe(databaseError);
  });
});

// BR-004-16, AR-24 / TS-06: whether an auction is active is the one predicate (activeAuctionFilter),
// asked of the database with the injected clock's "now". That the predicate itself means what the
// in-memory isActive means is test/integration/active-predicate.spec.ts.
describe('AuctionsService.findActiveCodes', () => {
  function build(docs: unknown[], now: Date) {
    const repo = { find: vi.fn().mockReturnValue(new FakeQuery(docs)) };
    const service = new AuctionsService(
      repo as unknown as ServiceDeps[0],
      {} as ServiceDeps[1],
      { get: vi.fn().mockReturnValue(undefined) } as unknown as ServiceDeps[2],
      new FakeClock(now),
    );
    return { service, repo };
  }

  it('asks for the given codes under the active predicate at the clock now', async () => {
    const { service, repo } = build([{ code: 'A1' }, { code: 'A3' }], NOW);

    await expect(service.findActiveCodes(['A1', 'A2', 'A3'])).resolves.toEqual(
      new Set(['A1', 'A3']),
    );
    expect(repo.find).toHaveBeenCalledWith({
      code: serverOperators({ $in: ['A1', 'A2', 'A3'] }),
      ...activeAuctionFilter(NOW),
    });
  });

  it('moves with the clock: a later now is a later bound in the same query', async () => {
    const later = new Date('2026-01-16T00:00:00.001Z');
    const { service, repo } = build([], later);

    await service.findActiveCodes(['A1']);

    expect(repo.find).toHaveBeenCalledWith({
      code: serverOperators({ $in: ['A1'] }),
      ...activeAuctionFilter(later),
    });
  });
});

// AR-24, AR-35, SC-04: the favorites listing reads at one instant the caller chooses and every query
// is bounded in time like the search.
describe('AuctionsService.findByCodes and findActiveCodes: instant and time limit', () => {
  const LATER = new Date('2026-01-16T00:00:00.001Z');
  // the only round is between NOW and LATER: active at NOW, passed at LATER
  const doc = {
    code: 'A1',
    available: true,
    updatedAt: NOW,
    rounds: [{ label: '1º', date: new Date('2026-01-15T18:00:00.000Z') }],
  };

  function build(maxTimeMs?: number) {
    const query = new FakeQuery([doc]);
    const repo = { find: vi.fn().mockReturnValue(query) };
    const service = new AuctionsService(
      repo as unknown as ServiceDeps[0],
      {} as ServiceDeps[1],
      {
        get: vi
          .fn()
          .mockReturnValue(
            maxTimeMs === undefined ? undefined : { cache: {}, search: { maxTimeMs } },
          ),
      } as unknown as ServiceDeps[2],
      new FakeClock(NOW),
    );
    return { service, query, repo };
  }

  it('findByCodes maps `active` with the given instant, not the clock', async () => {
    const { service } = build();

    const [atClock] = await service.findByCodes(['A1']);
    const [atGiven] = await service.findByCodes(['A1'], LATER);

    expect(atClock?.active).toBe(true);
    expect(atGiven?.active).toBe(false);
  });

  it('findActiveCodes asks the predicate at the given instant', async () => {
    const { service, repo } = build();

    await service.findActiveCodes(['A1'], LATER);

    expect(repo.find).toHaveBeenCalledWith({
      code: serverOperators({ $in: ['A1'] }),
      ...activeAuctionFilter(LATER),
    });
  });

  it.each([
    ['findByCodes', (service: AuctionsService) => service.findByCodes(['A1'])],
    ['findActiveCodes', (service: AuctionsService) => service.findActiveCodes(['A1'])],
  ])('%s: a query that passed its time limit is SEARCH_BUSY (AR-35)', async (_name, run) => {
    const { service, repo } = build();
    repo.find.mockReturnValue(new FakeQuery(Object.assign(new Error('time'), { code: 50 })));

    await expect(run(service)).rejects.toEqual(new DomainError('SEARCH_BUSY'));
  });

  it('both queries carry maxTimeMS from the configuration', async () => {
    const { service, query } = build(4321);

    await service.findByCodes(['A1']);
    await service.findActiveCodes(['A1']);

    expect(query.calls['maxTimeMS']).toEqual([[4321], [4321]]);
  });
});
