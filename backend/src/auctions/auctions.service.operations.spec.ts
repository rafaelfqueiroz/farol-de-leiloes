// The rest of AuctionsService below the database (TS-01): the page the list query cuts, the by-code
// reads, the neighborhoods cache. The model and the cache are stand-ins (FakeQuery for the chains,
// TS-03); time is a FakeClock (TS-06). The real queries are covered by test/integration.
import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { AuctionsService } from './auctions.service.js';
import { activeAuctionFilter } from './utils/auction-filters.js';
import { PhaseModality } from './schemas/auction.schema.js';
import { DomainError } from '../common/errors/domain-error.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { FakeQuery } from '../../test/fakes/fake-query.js';

type Deps = ConstructorParameters<typeof AuctionsService>;

const NOW = new Date('2026-01-15T12:00:00.000Z');
const d128 = (value: string) => Types.Decimal128.fromString(value);

function build(
  repo: Record<string, unknown> = {},
  cache: Record<string, unknown> = {},
  cacheOn = false,
) {
  const configService = {
    get: vi.fn().mockReturnValue(cacheOn ? { cache: { neighborhoodsEnabled: true } } : undefined),
  };
  const service = new AuctionsService(
    repo as unknown as Deps[0],
    cache as unknown as Deps[1],
    configService as unknown as Deps[2],
    new FakeClock(NOW),
  );
  return { service, repo, cache };
}

describe('AuctionsService.query paging', () => {
  it('counts every match and cuts the requested page in one aggregation each, mapping the page', async () => {
    const doc = {
      _id: new Types.ObjectId('64b7f0000000000000000001'),
      code: 'A1',
      updatedAt: NOW,
      phases: [{ modality: PhaseModality.ONLINE_SALES, minimumPrice: d128('100.5') }],
    };
    const repo = {
      aggregate: vi
        .fn()
        .mockReturnValueOnce(new FakeQuery([{ _id: doc._id }]))
        .mockReturnValueOnce(new FakeQuery([{ total: 41 }])),
      find: vi.fn().mockReturnValue(new FakeQuery([doc])),
    };

    const page = await build(repo).service.query({}, { page: 3, pageSize: 20 });

    const [results, count] = repo.aggregate.mock.calls as [
      [Record<string, unknown>[]],
      [Record<string, unknown>[]],
    ];
    // Page 3 of 20 skips (3 - 1) * 20 = 40 documents; every order ends with the code (BR-005-12).
    expect(results[0].map((stage) => Object.keys(stage)[0])).toEqual(
      expect.arrayContaining(['$match', '$project', '$sort', '$skip', '$limit']),
    );
    expect(results[0].find((stage) => '$skip' in stage)).toEqual({ $skip: 40 });
    expect(results[0].find((stage) => '$limit' in stage)).toEqual({ $limit: 20 });
    expect(count[0].slice(-1)).toEqual([{ $count: 'total' }]);
    expect(page).toMatchObject({ total: 41, page: 3, pageSize: 20 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.code).toBe('A1');
    expect(page.items[0]?.currentPhase?.minimumPrice?.toString()).toBe('100.5');
  });

  it('answers a total of 0 when nothing matches', async () => {
    const repo = {
      aggregate: vi
        .fn()
        .mockReturnValueOnce(new FakeQuery([]))
        .mockReturnValueOnce(new FakeQuery([])),
    };

    await expect(build(repo).service.query({}, { page: 1, pageSize: 20 })).resolves.toMatchObject({
      items: [],
      total: 0,
    });
  });
});

describe('AuctionsService.findByCodes', () => {
  it('answers nothing for an empty list without querying', async () => {
    const repo = { find: vi.fn() };
    await expect(build(repo).service.findByCodes([])).resolves.toEqual([]);
    expect(repo.find).not.toHaveBeenCalled();
  });

  it('maps the auctions among the codes, unavailable and inactive ones too (BR-004-17)', async () => {
    const repo = {
      find: vi.fn().mockReturnValue(new FakeQuery([{ code: 'A1', updatedAt: NOW }])),
    };

    const auctions = await build(repo).service.findByCodes(['A1', 'A2']);

    expect(repo.find).toHaveBeenCalledWith({ code: serverOperators({ $in: ['A1', 'A2'] }) });
    expect(auctions.map((a) => a.code)).toEqual(['A1']);
  });
});

describe('AuctionsService.findActiveCodes edge', () => {
  it('answers an empty set for an empty list without querying', async () => {
    const repo = { find: vi.fn() };
    await expect(build(repo).service.findActiveCodes([])).resolves.toEqual(new Set());
    expect(repo.find).not.toHaveBeenCalled();
  });
});

describe('AuctionsService reads for other modules', () => {
  it('findByCode maps the auction it finds and answers null for none', async () => {
    const repo = { findOne: vi.fn() };
    const { service } = build(repo);
    repo.findOne.mockReturnValueOnce(new FakeQuery({ code: 'A1', updatedAt: NOW }));
    repo.findOne.mockReturnValueOnce(new FakeQuery(null));

    await expect(service.findByCode('A1')).resolves.toMatchObject({ code: 'A1', available: true });
    await expect(service.findByCode('A2')).resolves.toBeNull();
  });

  it('getAllCodes lists the active auctions, newest update first, as code and date only', async () => {
    const query = new FakeQuery([{ code: 'A1', updatedAt: NOW, title: 'not exposed' }]);
    const repo = { find: vi.fn().mockReturnValue(query) };

    await expect(build(repo).service.getAllCodes()).resolves.toEqual([
      { code: 'A1', updatedAt: NOW },
    ]);
    expect(repo.find).toHaveBeenCalledWith(activeAuctionFilter(NOW));
    expect(query.calls['select']).toEqual([['code updatedAt']]);
    expect(query.calls['sort']).toEqual([[{ updatedAt: -1 }]]);
  });

  it('toAuction maps a stored record the way the list does', () => {
    const auction = build().service.toAuction({
      code: 'A1',
      updatedAt: NOW,
      image: { originalUrl: 'https://caixa.test/i.jpg', mimeType: 'image/jpeg' },
    });

    expect(auction).toMatchObject({
      code: 'A1',
      imageUrl: 'https://caixa.test/i.jpg',
      available: true,
      fulfilled: false,
      editalUrl: null,
    });
  });
});

describe('AuctionsService options lists (SPEC-005 BR-005-09)', () => {
  const aggregateOf = (ids: unknown[]) => ({
    aggregate: vi.fn().mockReturnValue(new FakeQuery(ids.map((_id) => ({ _id })))),
  });
  type Stage = { $match?: { $and: Record<string, unknown>[] }; $group?: unknown };

  const pipelineOf = (repo: ReturnType<typeof aggregateOf>) =>
    (repo.aggregate.mock.calls[0] as [Stage[]])[0];

  it('lists the distinct neighborhoods of the active properties of the cities, exactly, sorted pt-BR', async () => {
    const repo = aggregateOf(['JARDIM', 'ÁGUAS', 'CENTRO']);

    const result = await build(repo).service.getNeighborhoods('sp', ['SAO PAULO (SP)', 'SANTOS']);

    expect(result).toEqual(['ÁGUAS', 'CENTRO', 'JARDIM']);
    const [match, group] = pipelineOf(repo) as [Stage, Stage];
    expect(match.$match?.$and[0]).toEqual(activeAuctionFilter(NOW));
    // The text is a value of `$in`, never a pattern: no regex survives (SC-10).
    expect(match.$match?.$and[1]).toEqual({
      'address.state': 'SP',
      'address.city': { $in: ['SAO PAULO (SP)', 'SANTOS'] },
    });
    expect(match.$match?.$and[2]).toEqual({
      'address.neighborhood': { $type: 'string', $ne: '' },
    });
    expect(group).toEqual({ $group: { _id: '$address.neighborhood' } });
  });

  it('lists the cities of a state and the property types, narrowed when asked', async () => {
    const cities = aggregateOf(['PARNAMIRIM', 'NATAL']);
    await expect(build(cities).service.getCities('rn')).resolves.toEqual(['NATAL', 'PARNAMIRIM']);
    expect(pipelineOf(cities)[0]?.$match?.$and[1]).toEqual({ 'address.state': 'RN' });

    const types = aggregateOf(['Casa', 'Apartamento']);
    await expect(build(types).service.getPropertyTypes('rn', ['NATAL'])).resolves.toEqual([
      'Apartamento',
      'Casa',
    ]);
    expect(pipelineOf(types)[0]?.$match?.$and[1]).toEqual({
      'address.state': 'RN',
      'address.city': { $in: ['NATAL'] },
    });
    expect(pipelineOf(types)[0]?.$match?.$and[2]).toEqual({
      propertyType: { $type: 'string', $ne: '' },
    });

    const everywhere = aggregateOf([]);
    await build(everywhere).service.getPropertyTypes();
    expect(pipelineOf(everywhere)[0]?.$match?.$and[1]).toEqual({});
  });

  it.each([
    ['getNeighborhoods', [{ $ne: null }, ['A']], 'state'],
    ['getNeighborhoods', ['SP', 'A'], 'city'],
    ['getNeighborhoods', ['SP', [{ $ne: null }]], 'city'],
    ['getCities', [{ $ne: null }], 'state'],
    ['getPropertyTypes', [7, undefined], 'state'],
    ['getPropertyTypes', ['SP', [{ $ne: null }]], 'city'],
  ] as const)('%s refuses a value that is not text (SC-10)', async (method, args, field) => {
    const repo = aggregateOf([]);
    const service = build(repo).service as unknown as Record<string, (...a: unknown[]) => unknown>;

    await expect(Promise.resolve().then(() => service[method]?.(...args))).rejects.toEqual(
      new DomainError('VALIDATION_FAILED', { fields: [field] }),
    );
    expect(repo.aggregate).not.toHaveBeenCalled();
  });

  it('does not read or write the cache when it is disabled', async () => {
    const cache = { get: vi.fn(), set: vi.fn() };

    await build(aggregateOf(['A']), cache, false).service.getNeighborhoods('SP', ['X']);

    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('answers from the cache on a hit, without the database', async () => {
    const repo = aggregateOf([]);
    const cache = { get: vi.fn().mockResolvedValue(['CACHED']), set: vi.fn() };

    await expect(
      build(repo, cache, true).service.getNeighborhoods('sp', ['B', 'A']),
    ).resolves.toEqual(['CACHED']);

    // The key is stable across the order the cities came in.
    expect(cache.get).toHaveBeenCalledWith('options:0:neighborhoods:SP:A|B');
    expect(repo.aggregate).not.toHaveBeenCalled();
  });

  it('queries and then caches on a miss', async () => {
    const repo = aggregateOf(['CENTRO']);
    const cache = { get: vi.fn().mockResolvedValue(undefined), set: vi.fn() };

    await expect(build(repo, cache, true).service.getNeighborhoods('sp', ['A'])).resolves.toEqual([
      'CENTRO',
    ]);

    expect(cache.set).toHaveBeenCalledWith('options:0:neighborhoods:SP:A', ['CENTRO']);
  });

  it('caches each list under its own key', async () => {
    const cache = { get: vi.fn().mockResolvedValue(undefined), set: vi.fn() };
    const { service } = build(aggregateOf(['X']), cache, true);

    await service.getCities('rn');
    await service.getPropertyTypes('rn', ['B', 'A']);
    await service.getPropertyTypes();

    expect(cache.set.mock.calls.map(([key]) => key)).toEqual([
      'options:0:cities:RN',
      'options:0:propertyTypes:RN:A|B',
      'options:0:propertyTypes::',
    ]);
  });
});

describe('AuctionsService.invalidateNeighborhoodsCache (#54)', () => {
  it('moves every options key to a new generation, so no earlier entry is read again', async () => {
    const cache = { get: vi.fn().mockResolvedValue(undefined), set: vi.fn() };
    const repo = { aggregate: vi.fn().mockImplementation(() => new FakeQuery([])) };
    const { service } = build(repo, cache, true);

    await service.getCities('RN');
    await service.invalidateNeighborhoodsCache();
    await service.getCities('RN');

    expect(cache.get.mock.calls.map(([key]) => key)).toEqual([
      'options:0:cities:RN',
      'options:1:cities:RN',
    ]);
    expect(repo.aggregate).toHaveBeenCalledTimes(2);
  });
});
