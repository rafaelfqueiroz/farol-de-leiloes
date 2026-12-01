// SPEC-005 review (SC-33) P2-3, P2-4, P3-1: the options lists are cached ONE ENTRY PER STATE (every
// city and its neighborhoods and property types), so what a visitor sends can never make a key:
// the key space is bounded by the states, a `|` in a city cannot collide two requests, and no
// visitor text reaches a log line. The cache is an in-memory stand-in that counts its keys.
import { describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { AuctionsService } from './auctions.service.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { FakeQuery } from '../../test/fakes/fake-query.js';

type Deps = ConstructorParameters<typeof AuctionsService>;
const NOW = new Date('2026-03-10T12:00:00.000Z');

class CountingCache {
  readonly entries = new Map<string, unknown>();
  get = vi.fn((key: string) => Promise.resolve(this.entries.get(key)));
  set = vi.fn((key: string, value: unknown) => {
    this.entries.set(key, value);
    return Promise.resolve(value);
  });
  del = vi.fn((key: string) => {
    this.entries.delete(key);
    return Promise.resolve(true);
  });
}

/** What MongoDB answers for one state: a row per city, neighborhood and property type. */
const ROWS = [
  { _id: { city: 'NATAL', neighborhood: 'CENTRO', propertyType: 'Casa' } },
  { _id: { city: 'NATAL', neighborhood: 'PONTA NEGRA', propertyType: 'Apartamento' } },
  { _id: { city: 'NATAL', neighborhood: 'CENTRO', propertyType: null } },
  { _id: { city: 'PARNAMIRIM', neighborhood: 'NOVA PARNAMIRIM', propertyType: 'Casa' } },
  { _id: { city: 'PARNAMIRIM', propertyType: 'Terreno' } },
  { _id: { city: 'MOSSORO', neighborhood: '', propertyType: 'Casa' } },
];

function build(rows: unknown[] = ROWS) {
  const cache = new CountingCache();
  const repo = { aggregate: vi.fn().mockImplementation(() => new FakeQuery(rows)) };
  const service = new AuctionsService(
    repo as unknown as Deps[0],
    cache as unknown as Deps[1],
    {
      get: vi.fn().mockReturnValue({ cache: { neighborhoodsEnabled: true } }),
    } as unknown as Deps[2],
    new FakeClock(NOW),
  );
  return { service, cache, repo };
}

describe('the options cache has one entry per state (P2-3)', () => {
  it('holds a bounded number of keys however many different cities are asked for', async () => {
    const { service, cache, repo } = build();

    for (let i = 1; i <= 1000; i += 1) {
      await service.getNeighborhoods('RN', [`X${i}`]);
      await service.getPropertyTypes('RN', [`Y${i}`]);
    }

    expect(cache.entries.size).toBeLessThanOrEqual(1);
    expect(repo.aggregate).toHaveBeenCalledTimes(1); // one aggregation per state, then memory
  });

  it('answers the cities, neighborhoods and property types of any city list from the one entry', async () => {
    const { service, repo } = build();

    await expect(service.getCities('RN')).resolves.toEqual(['MOSSORO', 'NATAL', 'PARNAMIRIM']);
    await expect(service.getNeighborhoods('RN', ['NATAL'])).resolves.toEqual([
      'CENTRO',
      'PONTA NEGRA',
    ]);
    await expect(service.getNeighborhoods('RN', ['PARNAMIRIM', 'NATAL'])).resolves.toEqual([
      'CENTRO',
      'NOVA PARNAMIRIM',
      'PONTA NEGRA',
    ]);
    await expect(service.getPropertyTypes('RN', ['NATAL'])).resolves.toEqual([
      'Apartamento',
      'Casa',
    ]);
    await expect(service.getPropertyTypes('RN')).resolves.toEqual([
      'Apartamento',
      'Casa',
      'Terreno',
    ]);
    expect(repo.aggregate).toHaveBeenCalledTimes(1);
  });

  it('matches a city as typed or in Caixa form, and answers nothing for a city the state lacks', async () => {
    const { service } = build();

    await expect(service.getNeighborhoods('RN', ['Natal'])).resolves.toEqual([
      'CENTRO',
      'PONTA NEGRA',
    ]);
    await expect(service.getNeighborhoods('RN', ['Nowhere'])).resolves.toEqual([]);
    await expect(service.getPropertyTypes('RN', ['Nowhere'])).resolves.toEqual([]);
  });

  it('keeps one entry per state, and one for a lookup across states', async () => {
    const { service, cache } = build();

    await service.getCities('RN');
    await service.getCities('sp');
    await service.getPropertyTypes(undefined, ['NATAL']);
    await service.getPropertyTypes(undefined, ['OTHER']);

    expect(cache.entries.size).toBe(3);
  });

  it('does not cache a state with no active property', async () => {
    const { service, cache } = build([]);

    await expect(service.getCities('RN')).resolves.toEqual([]);
    expect(cache.entries.size).toBe(0);
  });

  it('drops the entries of the previous generation on invalidation, so none is orphaned', async () => {
    const { service, cache, repo } = build();
    await service.getCities('RN');
    await service.getCities('SP');
    expect(cache.entries.size).toBe(2);

    await service.invalidateNeighborhoodsCache();
    expect(cache.entries.size).toBe(0);

    await service.getCities('RN');
    expect(cache.entries.size).toBe(1);
    expect(repo.aggregate).toHaveBeenCalledTimes(3);
  });
});

describe('a "|" in a city cannot poison the cache (P2-4)', () => {
  it('answers the real two-city request after a request for one city called "NATAL|PARNAMIRIM"', async () => {
    const { service } = build();

    await expect(service.getNeighborhoods('RN', ['NATAL|PARNAMIRIM'])).resolves.toEqual([]);

    await expect(service.getNeighborhoods('RN', ['NATAL', 'PARNAMIRIM'])).resolves.toEqual([
      'CENTRO',
      'NOVA PARNAMIRIM',
      'PONTA NEGRA',
    ]);
    await expect(service.getPropertyTypes('RN', ['NATAL|PARNAMIRIM'])).resolves.toEqual([]);
    await expect(service.getPropertyTypes('RN', ['NATAL', 'PARNAMIRIM'])).resolves.toEqual([
      'Apartamento',
      'Casa',
      'Terreno',
    ]);
  });
});

describe('no visitor text in a log line (P3-1, SC-15)', () => {
  it('logs nothing of the cities asked for, on a miss or a hit', async () => {
    const lines: string[] = [];
    const spies = (['debug', 'log', 'warn', 'error', 'verbose'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        lines.push(JSON.stringify(args));
      }),
    );
    const { service } = build();

    await service.getNeighborhoods('RN', ['Fulano 123.456.789-00']);
    await service.getNeighborhoods('RN', ['Fulano 123.456.789-00']);
    await service.getPropertyTypes('RN', ['Fulano 123.456.789-00']);

    expect(lines.join('\n')).not.toMatch(/Fulano|123\.456/);
    spies.forEach((spy) => spy.mockRestore());
  });
});
