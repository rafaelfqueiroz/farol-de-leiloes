// The saved-filter plan limit is a typed setting (AR-43), not a constant in the service. The
// repository is stubbed: what is under test is which number the service compares the count against.
import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../common/errors/domain-error.js';
import { SavedFiltersService } from './saved-filters.service.js';
import { testBusinessConfig } from '../../test/support/test-env.js';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';

const ctx = await anAccessContext('64b7f0000000000000000001');

type ServiceDeps = ConstructorParameters<typeof SavedFiltersService>;

// SPEC-008: what these specs do not use (the alert baselines, the search, the transaction, the clock).
const NO_ALERT_DEPS = [{}, {}, {}, {}] as unknown as [
  ServiceDeps[2],
  ServiceDeps[3],
  ServiceDeps[4],
  ServiceDeps[5],
];

describe('SavedFiltersService.create plan limit (AR-43)', () => {
  function build(count: number, overrides: Record<string, string | undefined> = {}) {
    const save = vi.fn().mockImplementation((_ctx: unknown, doc: object) =>
      Promise.resolve({
        ...doc,
        _id: { toString: () => 'new-id' },
        createdAt: new Date('2026-01-15T12:00:00.000Z'),
      }),
    );
    const repository = {
      count: vi.fn().mockResolvedValue(count),
      findHeldSlots: vi.fn().mockResolvedValue(Array.from({ length: count }, (_, i) => i + 1)),
      create: save,
      rename: vi.fn(),
    };
    const service = new SavedFiltersService(
      repository as unknown as ServiceDeps[0],
      testBusinessConfig(overrides),
      ...NO_ALERT_DEPS,
    );
    return { service, save, repository };
  }

  it('refuses at the default limit of 10, with the limit in the error context', async () => {
    const { service, save } = build(10);

    await expect(service.create(ctx, 'Natal', {})).rejects.toMatchObject({
      code: 'SAVED_FILTER_LIMIT_REACHED',
      context: { limit: 10 },
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('allows the last slot under the default limit', async () => {
    const { service, save } = build(9);

    await expect(service.create(ctx, 'Natal', {})).resolves.toMatchObject({ name: 'Natal' });
    expect(save).toHaveBeenCalledOnce();
  });

  it('follows SAVED_FILTERS_MAX_PER_USER with no code change', async () => {
    const lower = build(3, { SAVED_FILTERS_MAX_PER_USER: '3' });
    await expect(lower.service.create(ctx, 'Natal', {})).rejects.toMatchObject({
      code: 'SAVED_FILTER_LIMIT_REACHED',
      context: { limit: 3 },
    });

    const higher = build(10, { SAVED_FILTERS_MAX_PER_USER: '25' });
    await expect(higher.service.create(ctx, 'Natal', {})).resolves.toMatchObject({
      name: 'Natal',
    });
  });
});

describe('SavedFiltersService.create names and places (BR-007-09, AR-15)', () => {
  const duplicate = (keyPattern: Record<string, number>) =>
    Object.assign(new Error('E11000'), { code: 11000, keyPattern });

  function build(held: number[][], failures: unknown[] = []) {
    const heldSlots = vi.fn();
    for (const slots of held) heldSlots.mockResolvedValueOnce(slots);
    const create = vi.fn().mockImplementation((_ctx: unknown, doc: object) => {
      const failure = failures.shift();
      if (failure) return Promise.reject(failure as Error);
      return Promise.resolve({ ...doc, _id: { toString: () => 'id' }, createdAt: new Date() });
    });
    const repository = {
      count: vi.fn().mockResolvedValue(held[0]?.length ?? 0),
      findHeldSlots: heldSlots,
      create,
      rename: vi.fn(),
    };
    const service = new SavedFiltersService(
      repository as unknown as ServiceDeps[0],
      testBusinessConfig({ SAVED_FILTERS_MAX_PER_USER: '2' }),
      ...NO_ALERT_DEPS,
    );
    return { service, create, repository };
  }

  it('stores the trimmed name, its key and the lowest free place', async () => {
    const { service, create } = build([[1]]);

    await service.create(ctx, '  Natal Casas ', {});

    expect(create).toHaveBeenCalledWith(ctx, {
      name: 'Natal Casas',
      nameKey: 'natal casas',
      slot: 2,
      filters: {},
    });
  });

  it('looks again when another request took the place first, ending in the limit', async () => {
    const { service, create } = build([[1], [1, 2]], [duplicate({ userId: 1, slot: 1 })]);

    await expect(service.create(ctx, 'B', {})).rejects.toMatchObject({
      code: 'SAVED_FILTER_LIMIT_REACHED',
      context: { limit: 2 },
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('takes the new filter back, and its alert baseline with it, in one transaction when the count after the insert is over the limit (AR-15, BR-008-14)', async () => {
    const { repository } = build([[1]]);
    repository.count.mockReset().mockResolvedValueOnce(1).mockResolvedValueOnce(3);
    const deleteByIdInSession = vi.fn().mockResolvedValue(true);
    const deleteOfFilter = vi.fn().mockResolvedValue(undefined);
    const session = { session: true };
    Object.assign(repository, { deleteByIdInSession });
    const service = new SavedFiltersService(
      repository as unknown as ServiceDeps[0],
      testBusinessConfig({ SAVED_FILTERS_MAX_PER_USER: '2' }),
      { deleteOfFilter } as unknown as ServiceDeps[2],
      {} as ServiceDeps[3],
      { transaction: (run: (s: unknown) => Promise<unknown>) => run(session) } as ServiceDeps[4],
      {} as ServiceDeps[5],
    );

    await expect(service.create(ctx, 'B', {})).rejects.toMatchObject({
      code: 'SAVED_FILTER_LIMIT_REACHED',
      context: { limit: 2 },
    });
    expect(deleteByIdInSession).toHaveBeenCalledWith(ctx, 'id', session);
    expect(deleteOfFilter).toHaveBeenCalledWith(ctx, 'id', session);
  });

  it('retries into the next free place when the lost one leaves room', async () => {
    const { service, create } = build([[], [1]], [duplicate({ userId: 1, slot: 1 })]);

    await expect(service.create(ctx, 'B', {})).resolves.toMatchObject({ name: 'B' });
    expect(create).toHaveBeenLastCalledWith(ctx, expect.objectContaining({ slot: 2 }));
  });

  it.each([['the nameKey index', { userId: 1, nameKey: 1 }]])(
    'answers SAVED_FILTER_NAME_TAKEN, never a 500, when %s refuses the insert',
    async (_n, key) => {
      const { service } = build([[]], [duplicate(key)]);

      await expect(service.create(ctx, 'Natal', {})).rejects.toEqual(
        new DomainError('SAVED_FILTER_NAME_TAKEN'),
      );
    },
  );

  it('lets any other database failure through', async () => {
    const { service } = build([[]], [new Error('connection lost')]);

    await expect(service.create(ctx, 'Natal', {})).rejects.toThrow('connection lost');
  });

  it('refuses a blank or non-text name without touching the database', async () => {
    const { service, repository } = build([[]]);

    await expect(service.create(ctx, '   ', {})).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(service.create(ctx, { $gt: '' } as unknown as string, {})).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(repository.count).not.toHaveBeenCalled();
  });
});

describe('SavedFiltersService.rename (BR-007-11)', () => {
  function build(rename: ReturnType<typeof vi.fn>) {
    const repository = { rename };
    const service = new SavedFiltersService(
      repository as unknown as ServiceDeps[0],
      testBusinessConfig(),
      ...NO_ALERT_DEPS,
    );
    return { service, rename };
  }

  const stored = {
    _id: { toString: () => 'id' },
    name: 'Novo',
    filters: {},
    createdAt: new Date('2026-01-15T12:00:00.000Z'),
  };

  it('renames with the trimmed name and its key', async () => {
    const { service, rename } = build(vi.fn().mockResolvedValue(stored));

    await expect(service.rename(ctx, 'abc', ' Novo ')).resolves.toMatchObject({ name: 'Novo' });
    expect(rename).toHaveBeenCalledWith(ctx, 'abc', 'Novo', 'novo');
  });

  it('answers SAVED_FILTER_NAME_TAKEN when a unique index refuses the new name', async () => {
    const { service } = build(
      vi.fn().mockRejectedValue(Object.assign(new Error('E11000'), { code: 11000 })),
    );

    await expect(service.rename(ctx, 'abc', 'Natal')).rejects.toEqual(
      new DomainError('SAVED_FILTER_NAME_TAKEN'),
    );
  });

  it('lets the not-found of the repository through (AR-14)', async () => {
    const { service } = build(vi.fn().mockRejectedValue(new DomainError('SAVED_FILTER_NOT_FOUND')));

    await expect(service.rename(ctx, 'abc', 'Natal')).rejects.toEqual(
      new DomainError('SAVED_FILTER_NOT_FOUND'),
    );
  });
});

describe('SavedFiltersService.findPage reports the limit (SPEC-007 BR-007-11, AR-43)', () => {
  function build(overrides: Record<string, string | undefined> = {}) {
    const repository = {
      count: vi.fn().mockResolvedValue(0),
      findPage: vi.fn().mockResolvedValue([]),
    };
    return new SavedFiltersService(
      repository as unknown as ServiceDeps[0],
      testBusinessConfig(overrides),
      ...NO_ALERT_DEPS,
    );
  }

  it('answers the page with the per-account limit, 10 by default', async () => {
    const page = await build().findPage(ctx, { page: 1, pageSize: 20 });

    expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 20, limit: 10 });
  });

  it('follows SAVED_FILTERS_MAX_PER_USER with no code change', async () => {
    const page = await build({ SAVED_FILTERS_MAX_PER_USER: '3' }).findPage(ctx, {
      page: 1,
      pageSize: 20,
    });

    expect(page.limit).toBe(3);
  });
});
