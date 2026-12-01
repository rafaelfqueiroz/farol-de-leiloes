// SPEC-005 review (SC-33) P2-1, P3-3: the search is bounded in work and in time. The slim page
// (ids and sort keys only), the full documents fetched by id in the sorted order, maxTimeMS on every
// query, and a query that runs out of time answers SEARCH_BUSY instead of an unhandled fault.
import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { Logger } from '@nestjs/common';
import { AuctionsService } from './auctions.service.js';
import { DomainError } from '../common/errors/domain-error.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { FakeQuery } from '../../test/fakes/fake-query.js';

type Deps = ConstructorParameters<typeof AuctionsService>;
const NOW = new Date('2026-01-15T12:00:00.000Z');
const PAGE = { page: 2, pageSize: 2 };

function build(repo: Record<string, unknown>, maxTimeMs?: number) {
  const configService = {
    get: vi
      .fn()
      .mockReturnValue(maxTimeMs === undefined ? undefined : { cache: {}, search: { maxTimeMs } }),
  };
  return new AuctionsService(
    repo as unknown as Deps[0],
    {} as Deps[1],
    configService as unknown as Deps[2],
    new FakeClock(NOW),
  );
}

const id = (n: number) => new Types.ObjectId(`64b7f00000000000000000${String(n).padStart(2, '0')}`);

describe('AuctionsService.query: bounded work (P2-1)', () => {
  it('sorts a slim projection and then loads the full documents of the page by id, in the sorted order', async () => {
    const find = new FakeQuery([
      { _id: id(1), code: 'A', updatedAt: NOW },
      { _id: id(2), code: 'B', updatedAt: NOW },
    ]);
    const repo = {
      // the page asked for B before A: the order of the ids is the order of the answer
      aggregate: vi
        .fn()
        .mockReturnValueOnce(new FakeQuery([{ _id: id(2) }, { _id: id(1) }]))
        .mockReturnValueOnce(new FakeQuery([{ total: 9 }])),
      find: vi.fn().mockReturnValue(find),
    };

    const page = await build(repo).query({}, PAGE);

    const [stages] = repo.aggregate.mock.calls[0] as [Record<string, unknown>[]];
    const names = stages.map((stage) => Object.keys(stage)[0]);
    expect(names).not.toContain('$unset');
    expect(names.indexOf('$project')).toBeLessThan(names.indexOf('$sort')); // slim BEFORE the sort
    expect(page.items.map((item) => item.code)).toEqual(['B', 'A']);
    expect(page.total).toBe(9);
    expect(repo.find).toHaveBeenCalledTimes(1);
  });

  it('loads nothing when the page is empty', async () => {
    const repo = {
      aggregate: vi
        .fn()
        .mockReturnValueOnce(new FakeQuery([]))
        .mockReturnValueOnce(new FakeQuery([])),
      find: vi.fn(),
    };

    await expect(build(repo).query({}, PAGE)).resolves.toMatchObject({ items: [], total: 0 });
    expect(repo.find).not.toHaveBeenCalled();
  });

  it('leaves out a property that vanished between the page and its load', async () => {
    const repo = {
      aggregate: vi
        .fn()
        .mockReturnValueOnce(new FakeQuery([{ _id: id(1) }, { _id: id(2) }]))
        .mockReturnValueOnce(new FakeQuery([{ total: 2 }])),
      find: vi.fn().mockReturnValue(new FakeQuery([{ _id: id(2), code: 'B', updatedAt: NOW }])),
    };

    const page = await build(repo).query({}, PAGE);

    expect(page.items.map((item) => item.code)).toEqual(['B']);
  });
});

describe('AuctionsService: a time limit on every query (P2-1)', () => {
  it('gives the page, the count and the load maxTimeMS, from the configuration', async () => {
    const find = new FakeQuery([{ _id: id(1), code: 'A', updatedAt: NOW }]);
    const repo = {
      aggregate: vi
        .fn()
        .mockReturnValueOnce(new FakeQuery([{ _id: id(1) }]))
        .mockReturnValueOnce(new FakeQuery([{ total: 1 }])),
      find: vi.fn().mockReturnValue(find),
    };

    await build(repo, 1234).query({}, PAGE);

    expect(repo.aggregate.mock.calls.map((call) => call[1])).toEqual([
      { maxTimeMS: 1234 },
      { maxTimeMS: 1234 },
    ]);
    expect(find.calls['maxTimeMS']).toEqual([[1234]]);
  });

  it('has a default when the configuration says nothing, and bounds the options queries too', async () => {
    const repo = { aggregate: vi.fn().mockReturnValue(new FakeQuery([])) };

    await build(repo).getCities('RN');

    expect(repo.aggregate.mock.calls[0]?.[1]).toEqual({ maxTimeMS: 5000 });
  });
});

describe('AuctionsService: a query that runs out of time (P3-3)', () => {
  const expired = Object.assign(new Error('operation exceeded time limit'), {
    code: 50,
    codeName: 'MaxTimeMSExpired',
  });

  it('answers SEARCH_BUSY, logs a warning without the request, and is not an unhandled fault', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const repo = {
      aggregate: vi.fn().mockReturnValue(new FakeQuery(expired)),
      find: vi.fn(),
    };

    await expect(build(repo).query({ city: ['Fulano 123.456.789-00'] }, PAGE)).rejects.toEqual(
      new DomainError('SEARCH_BUSY'),
    );
    await expect(build(repo).getCities('RN')).rejects.toEqual(new DomainError('SEARCH_BUSY'));

    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Fulano');
    warn.mockRestore();
  });

  it('lets any other fault through unchanged', async () => {
    const fault = new Error('connection lost');
    const repo = { aggregate: vi.fn().mockReturnValue(new FakeQuery(fault)), find: vi.fn() };

    await expect(build(repo).query({}, PAGE)).rejects.toBe(fault);
  });
});
