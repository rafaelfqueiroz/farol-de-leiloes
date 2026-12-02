// BR-007-04, AR-37: favoriting is race-safe. The unique index refuses the loser of a race; the
// loser reads the winner's row, and when that row was removed in between, inserts again instead of
// answering a 500. The model is stubbed: what is under test is the sequence of insert and read.
import { describe, expect, it, vi } from 'vitest';
import type { Model, Types } from 'mongoose';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';
import { FavoritesRepository, type FavoriteRecord } from './favorites.repository.js';
import type { FavoriteEntity } from './schemas/favorite.schema.js';

const ctx = await anAccessContext('64b7f0000000000000000001');
const duplicate = () => Object.assign(new Error('E11000'), { code: 11000 });
const auction = '64b7f0000000000000000009' as unknown as Types.ObjectId;
const record = { auctionCode: 'ABC12345' } as FavoriteRecord;

function build() {
  const repository = new FavoritesRepository({
    modelName: 'Favorite',
    schema: { path: () => ({}) },
  } as unknown as Model<FavoriteEntity>);
  const create = vi.spyOn(repository, 'create');
  const findByCode = vi.spyOn(repository, 'findByCode');
  return { repository, create, findByCode };
}

describe('FavoritesRepository.addIfAbsent', () => {
  it('answers the winner’s row when the insert is refused as a duplicate', async () => {
    const { repository, create, findByCode } = build();
    create.mockRejectedValueOnce(duplicate());
    findByCode.mockResolvedValueOnce(record);

    await expect(repository.addIfAbsent(ctx, 'ABC12345', auction)).resolves.toBe(record);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('inserts again when the winner’s row was removed between the refusal and the read', async () => {
    const { repository, create, findByCode } = build();
    create.mockRejectedValueOnce(duplicate()).mockResolvedValueOnce(record);
    findByCode.mockResolvedValueOnce(null);

    await expect(repository.addIfAbsent(ctx, 'ABC12345', auction)).resolves.toBe(record);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('gives up with the original fault after 3 attempts that keep losing to a vanishing winner', async () => {
    const { repository, create, findByCode } = build();
    create.mockRejectedValue(duplicate());
    findByCode.mockResolvedValue(null);

    await expect(repository.addIfAbsent(ctx, 'ABC12345', auction)).rejects.toMatchObject({
      code: 11000,
    });
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('rethrows any other fault at once', async () => {
    const { repository, create } = build();
    create.mockRejectedValueOnce(new Error('connection lost'));

    await expect(repository.addIfAbsent(ctx, 'ABC12345', auction)).rejects.toThrow(
      'connection lost',
    );
    expect(create).toHaveBeenCalledTimes(1);
  });
});
