// FavoritesService over a stubbed FavoritesRepository (TS-01): what it asks the repository and the
// auctions service. The account scoping itself is the repository's, proven against MongoDB in
// test/integration/favorites.service.spec.ts and through the API in
// test/isolation/favorites.isolation.spec.ts (SPEC-002 BR-002-02).
import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { FavoritesService } from './favorites.service.js';
import { DomainError } from '../common/errors/domain-error.js';
import { DEFAULT_FAKE_NOW, FakeClock } from '../../test/fakes/fake-clock.js';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';

type ServiceDeps = ConstructorParameters<typeof FavoritesService>;

const ctx = await anAccessContext('64b7f0000000000000000001');
const AUCTION_ID = new Types.ObjectId('64b7f00000000000000000aa');

function build(parts: { found?: unknown; auctions?: Record<string, unknown> } = {}) {
  const favorites = {
    findByCode: vi.fn().mockResolvedValue(parts.found ?? null),
    addIfAbsent: vi.fn().mockResolvedValue({}),
    removeByCode: vi.fn().mockResolvedValue(true),
    findCodes: vi.fn().mockResolvedValue(['A1']),
    findAddedCodes: vi.fn().mockResolvedValue([]),
  };
  const auctions = {
    findDocumentByCode: vi.fn().mockResolvedValue({ _id: AUCTION_ID, code: 'A1' }),
    findByCodes: vi.fn().mockResolvedValue([]),
    findActiveCodes: vi.fn().mockResolvedValue(new Set<string>()),
    toAuction: vi.fn((record: unknown) => ({ mapped: record })),
    ...parts.auctions,
  };
  const service = new FavoritesService(
    favorites as unknown as ServiceDeps[0],
    auctions as unknown as ServiceDeps[1],
    new FakeClock(),
  );
  return { service, favorites, auctions };
}

describe('FavoritesService.create', () => {
  it('BR-007-04: favorites the property whatever its availability and answers it', async () => {
    const stored = { _id: AUCTION_ID, code: 'A1', available: false };
    const { service, favorites } = build({
      auctions: { findDocumentByCode: vi.fn().mockResolvedValue(stored) },
    });

    await expect(service.create(ctx, 'A1')).resolves.toEqual({ mapped: stored });
    // BR-002-11: the account comes from the context; the payload never names it.
    expect(favorites.addIfAbsent).toHaveBeenCalledWith(ctx, 'A1', AUCTION_ID);
  });

  it('refuses an auction code nobody imported, before writing anything (#158)', async () => {
    const { service, favorites } = build({
      auctions: { findDocumentByCode: vi.fn().mockResolvedValue(null) },
    });

    await expect(service.create(ctx, 'nope')).rejects.toEqual(new DomainError('AUCTION_NOT_FOUND'));
    expect(favorites.addIfAbsent).not.toHaveBeenCalled();
  });
});

describe('FavoritesService.findPage (AR-24)', () => {
  it('reads the active set and the page at one instant, taken once per request', async () => {
    const ticks = [DEFAULT_FAKE_NOW, new Date('2026-01-15T12:00:00.500Z')];
    const clock = { now: vi.fn(() => ticks.shift() ?? new Date('2030-01-01T00:00:00.000Z')) };
    const { favorites, auctions } = build();
    favorites.findCodes.mockResolvedValue(['A1']);
    auctions.findActiveCodes.mockResolvedValue(new Set(['A1']));
    const service = new FavoritesService(
      favorites as unknown as ServiceDeps[0],
      auctions as unknown as ServiceDeps[1],
      clock as unknown as ServiceDeps[2],
    );

    await service.findPage(ctx, { page: 1, pageSize: 20 });

    expect(clock.now).toHaveBeenCalledTimes(1);
    expect(auctions.findActiveCodes).toHaveBeenCalledWith(['A1'], DEFAULT_FAKE_NOW);
    expect(auctions.findByCodes).toHaveBeenCalledWith(['A1'], DEFAULT_FAKE_NOW);
  });
});

describe('FavoritesService.findPageIncludingUnavailable (AR-28, BR-007-05, DL-007-09)', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 15, 12, minute));
  // Added newest to oldest: F1 withdrawn, F2 active, F3 deleted from the base, F4 active, F5 inactive.
  const stored = [
    { auctionCode: 'F1', createdAt: at(5) },
    { auctionCode: 'F2', createdAt: at(4) },
    { auctionCode: 'F3', createdAt: at(3) },
    { auctionCode: 'F4', createdAt: at(2) },
    { auctionCode: 'F5', createdAt: at(1) },
  ];
  const property = (code: string, active: boolean) => ({ code, active });
  const catalogue: Record<string, { code: string; active: boolean }> = {
    F1: property('F1', false),
    F2: property('F2', true),
    F4: property('F4', true),
    F5: property('F5', false),
  };

  function scenario(rows = stored) {
    const built = build({
      auctions: {
        findActiveCodes: vi.fn().mockResolvedValue(new Set(['F2', 'F4'])),
        findByCodes: vi.fn((codes: string[]) =>
          Promise.resolve(codes.flatMap((code) => catalogue[code] ?? [])),
        ),
      },
    });
    built.favorites.findAddedCodes.mockResolvedValue(rows);
    return built;
  }
  const summary = (page: { items: { code: string; active: boolean; auction: unknown }[] }) =>
    page.items.map((item) => [item.code, item.active, item.auction === null]);

  it('orders the whole list: active first, then the rest, each newest first; the total counts all', async () => {
    const { service, favorites, auctions } = scenario();

    const page = await service.findPageIncludingUnavailable(ctx, { page: 1, pageSize: 20 });

    expect(page).toMatchObject({ total: 5, page: 1, pageSize: 20 });
    expect(summary(page)).toEqual([
      ['F2', true, false],
      ['F4', true, false],
      ['F1', false, false],
      ['F3', false, true],
      ['F5', false, false],
    ]);
    expect(favorites.findAddedCodes).toHaveBeenCalledWith(ctx);
    expect(auctions.findActiveCodes).toHaveBeenCalledWith(
      ['F1', 'F2', 'F3', 'F4', 'F5'],
      DEFAULT_FAKE_NOW,
    );
  });

  it('AR-24: reads the active set and the page at one instant, taken once per request', async () => {
    const ticks = [new Date('2026-01-15T12:00:00.000Z'), new Date('2026-01-15T12:00:00.500Z')];
    const clock = { now: vi.fn(() => ticks.shift() ?? new Date('2030-01-01T00:00:00.000Z')) };
    const { favorites, auctions } = scenario();
    const service = new FavoritesService(
      favorites as unknown as ServiceDeps[0],
      auctions as unknown as ServiceDeps[1],
      clock as unknown as ServiceDeps[2],
    );

    await service.findPageIncludingUnavailable(ctx, { page: 1, pageSize: 20 });

    expect(clock.now).toHaveBeenCalledTimes(1);
    expect(auctions.findActiveCodes).toHaveBeenCalledWith(expect.any(Array), expect.any(Date));
    const [, activeAt] = auctions.findActiveCodes.mock.calls[0] as [string[], Date];
    const [, pageAt] = auctions.findByCodes.mock.calls[0] as [string[], Date];
    expect(activeAt).toEqual(new Date('2026-01-15T12:00:00.000Z'));
    expect(pageAt).toBe(activeAt);
  });

  it('keeps each favorite’s own createdAt as addedAt', async () => {
    const { service } = scenario();

    const page = await service.findPageIncludingUnavailable(ctx, { page: 1, pageSize: 20 });

    expect(page.items.map((item) => item.addedAt)).toEqual([at(4), at(2), at(5), at(3), at(1)]);
  });

  it('answers a page past the end with no items and the total of every favorite', async () => {
    const { service } = scenario();

    const page = await service.findPageIncludingUnavailable(ctx, { page: 4, pageSize: 2 });

    expect(page).toEqual({ items: [], total: 5, page: 4, pageSize: 2 });
  });

  it('pages after that order: [F2, F4], then [F1, F3], then [F5], total 5 each time', async () => {
    const { service, auctions } = scenario();

    const first = await service.findPageIncludingUnavailable(ctx, { page: 1, pageSize: 2 });
    const second = await service.findPageIncludingUnavailable(ctx, { page: 2, pageSize: 2 });
    const third = await service.findPageIncludingUnavailable(ctx, { page: 3, pageSize: 2 });

    expect([first, second, third].map((p) => p.items.map((i) => i.code))).toEqual([
      ['F2', 'F4'],
      ['F1', 'F3'],
      ['F5'],
    ]);
    expect([first.total, second.total, third.total]).toEqual([5, 5, 5]);
    // only the page's properties are loaded whole
    expect(auctions.findByCodes).toHaveBeenNthCalledWith(2, ['F1', 'F3'], DEFAULT_FAKE_NOW);
  });

  it('a page may straddle the two groups: size 3 gives [F2, F4, F1]', async () => {
    const { service } = scenario();

    const page = await service.findPageIncludingUnavailable(ctx, { page: 1, pageSize: 3 });

    expect(summary(page)).toEqual([
      ['F2', true, false],
      ['F4', true, false],
      ['F1', false, false],
    ]);
  });

  it('answers an empty page with total 0 and asks the auctions nothing', async () => {
    const { service, auctions } = scenario([]);

    const page = await service.findPageIncludingUnavailable(ctx, { page: 1, pageSize: 20 });

    expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    expect(auctions.findByCodes).toHaveBeenCalledWith([], DEFAULT_FAKE_NOW);
  });

  it('a favorite active a moment ago whose property vanished before the load is shown as gone', async () => {
    const { service, auctions } = scenario();
    auctions.findByCodes = vi.fn().mockResolvedValue([]);

    const page = await service.findPageIncludingUnavailable(ctx, { page: 1, pageSize: 1 });

    expect(summary(page)).toEqual([['F2', false, true]]);
  });

  it('keeps the repository’s order inside each group (createdAt ties are broken there by _id)', async () => {
    const tie = [
      { auctionCode: 'F4', createdAt: at(2) },
      { auctionCode: 'F2', createdAt: at(2) },
      { auctionCode: 'F5', createdAt: at(2) },
      { auctionCode: 'F1', createdAt: at(2) },
    ];
    const { service } = scenario(tie);

    const page = await service.findPageIncludingUnavailable(ctx, { page: 1, pageSize: 20 });

    expect(page.items.map((item) => item.code)).toEqual(['F4', 'F2', 'F5', 'F1']);
  });
});

// SC-10: a non-string code is "not a favorite" and never reaches the repository.
describe('FavoritesService.findOne and remove (SC-10)', () => {
  it('looks the code up in the account’s favorites', async () => {
    const favorite = { auctionCode: 'A1' };
    const { service, favorites } = build({ found: favorite });

    await expect(service.findOne(ctx, 'A1')).resolves.toBe(favorite);
    expect(favorites.findByCode).toHaveBeenCalledWith(ctx, 'A1');
  });

  it('finds and removes nothing, and never queries, for an object code', async () => {
    const { service, favorites } = build({ found: { auctionCode: 'A1' } });
    const operator = { $ne: null } as unknown as string;

    await expect(service.findOne(ctx, operator)).resolves.toBeNull();
    await expect(service.remove(ctx, operator)).resolves.toBe(false);
    expect(favorites.findByCode).not.toHaveBeenCalled();
    expect(favorites.removeByCode).not.toHaveBeenCalled();
  });

  it('removes the account’s favorite of a code', async () => {
    const { service, favorites } = build();

    await expect(service.remove(ctx, 'A1')).resolves.toBe(true);
    expect(favorites.removeByCode).toHaveBeenCalledWith(ctx, 'A1');
  });
});
